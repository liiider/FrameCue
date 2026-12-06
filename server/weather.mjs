const forecastFields = {
  current: "temperature_2m,weather_code,cloud_cover,wind_speed_10m",
  hourly: "temperature_2m,weather_code,cloud_cover,precipitation_probability,wind_speed_10m",
  daily: "sunrise,sunset", forecast_days: "5", timezone: "auto",
};

function json(body, status = 200, maxAge = 0) {
  return new Response(JSON.stringify(body), { status, headers: {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": maxAge ? "public, max-age=" + maxAge : "no-store",
  } });
}

function coordinate(params, key, max) {
  const raw = params.get(key);
  if (raw === null || !raw.trim()) return null;
  const number = Number(raw);
  return Number.isFinite(number) && Math.abs(number) <= max ? number : null;
}

export async function handleWeather(request) {
  const url = new URL(request.url);
  const search = url.pathname === "/api/places";
  if (!search && url.pathname !== "/api/weather") return json({ error: "未知接口" }, 404);
  if (request.method !== "GET") return json({ error: "请使用 GET" }, 405);
  let upstream;
  if (search) {
    const name = (url.searchParams.get("q") || "").trim();
    if (!name || name.length > 80) return json({ error: "请输入 1–80 字的地点名称" }, 400);
    upstream = new URL("https://geocoding-api.open-meteo.com/v1/search");
    upstream.search = new URLSearchParams({ name, count: "7", language: "zh", format: "json" });
  } else {
    const lat = coordinate(url.searchParams, "lat", 90);
    const lon = coordinate(url.searchParams, "lon", 180);
    if (lat === null || lon === null) return json({ error: "经纬度超出范围" }, 400);
    upstream = new URL("https://api.open-meteo.com/v1/forecast");
    const query=new URLSearchParams({ latitude: lat.toFixed(3), longitude: lon.toFixed(3), ...forecastFields });
    if(url.searchParams.get("timeformat")==="unixtime")query.set("timeformat","unixtime");
    upstream.search=query;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const result = await fetch(upstream, { signal: controller.signal, headers: { Accept: "application/json" },
      cf: { cacheTtl: search ? 86400 : 900, cacheEverything: true } });
    if (!result.ok) return json({ error: "数据提供方暂未响应" }, 503);
    const raw = await result.json();
    if (search) {
      const places = (raw.results || []).map(item => ({
        name: item.name, lat: item.latitude, lon: item.longitude, timezone: item.timezone,
        region: [item.admin1, item.country].filter(Boolean).join(" · "),
      }));
      return json({ places }, 200, 86400);
    }
    if (!raw.timezone || !raw.hourly?.time?.length) return json({ error: "预报数据不完整" }, 503);
    return json({ timezone: raw.timezone, current: raw.current, hourly: raw.hourly, daily: raw.daily, fetchedAt: Date.now() }, 200, 900);
  } catch {
    return json({ error: "天气服务暂时不可用" }, 503);
  } finally {
    clearTimeout(timer);
  }
}
