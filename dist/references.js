import {gallery} from './gallery.js';

const subjects={
 'sunset-pier':'栈桥','street-portrait':'街头人像','winter-forest':'树林','lake-pavilion':'古建',
 'shore-light':'波浪','layers-in-ice':'湖泊','roof-alley':'小巷','high-street':'城市俯瞰',
 'narrow-lane':'小巷','green-lane':'小巷','crossing-shadow':'街头行人','tea-lanterns':'灯笼',
 'neon-gate':'霓虹街头','harbour-lights':'夜间水岸','bridge-blue':'夜间桥梁','tower-reflection':'夜间水岸',
 'river-towers':'城市天际线','urban-canyon':'玻璃幕墙','single-tower':'高塔','white-walls':'庭院',
 'curve-facade':'现代建筑','round-roof':'古建','red-corridor':'拱廊','bridge-cable':'桥梁',
 'golden-pavilion':'古建','mist-peaks':'山脊','river-boats':'湖泊','rice-curves':'田野',
 'glacier-lake':'湖泊','tall-tree':'单树','forest-light':'树林','pink-canopy':'开花的树',
 'cascade':'瀑布','beach-huts':'海岸','wood-wharf':'栈桥','white-wave':'波浪','coast-bend':'海岸',
 'stair-window':'楼梯','stone-arches':'拱廊','metro-line':'车站','library-hall':'图书馆','round-light':'大厅',
 'stair-spiral':'楼梯','cosmos-petal':'单朵花','lotus-bloom':'单朵花','plum-branch':'开花的树',
 'tulip-field':'花丛','steamer':'蒸点','berry-cake':'甜点','cup-light':'咖啡','latte-leaf':'咖啡',
 'noodle-bowl':'面食','macaron-stack':'甜点','bike-profile':'骑行','trail-person':'旅途背影',
 'camera-pose':'街头人像','hat-portrait':'街头人像','fall-height':'瀑布','fall-arc':'瀑布',
 'train-hall':'车站','long-colonnade':'拱廊','ice-peak':'雪山','lonely-summit':'山脊',
 'climb-space':'攀岩','running-pair':'运动瞬间','passing-bike':'骑行'
};

export const references = [
  {
    rightsSource: "https://github.com/elementary/wallpapers/blob/ba8b274cbb0afeda198a62007480ce89d00052f1/debian/copyright#L5-L11",
    id: "sunset-pier", clue: "站到桥中央，放平地平线", preferredWindow: "sunset", title: "沿栈桥走向晚霞", src: "/media/pier.jpg", ratio: 1280 / 853,
    category: "水岸", guide: "leading", alt: "暮色下的木栈桥从近处宽阔的两角收窄，通向远方的湖岸",
    cue: "站到栈桥或走廊正中，将远端放在画面中央。让两侧边缘从下方两角伸入，再把地平线调平。",
    author: "Paul Carmona", source: "https://unsplash.com/photos/ces8_Bo7bhQ",
    license: "CC0", licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
  },
  {
    id: "street-portrait", clue: "人物靠左，右侧留白", title: "给视线留个方向", src: "/media/street.jpg", ratio: 1,
    category: "人像", guide: "thirds", alt: "一位摄影师从左侧俯身取景，视线伸向画面右侧的远处",
    cue: "站到人物侧面，等他专注做一件事。把眼睛放在上三分线附近，面朝的方向多留一点空间。",
    author: "Lav Varshney", source: "https://scikit-image.org/docs/0.21.x/api/skimage.data.html#skimage.data.camera",
    license: "CC0", licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
  },
  {
    rightsSource: "https://github.com/GNOME/gnome-backgrounds/blob/3.38.0/AUTHORS#L40-L41",
    id: "winter-forest", clue: "向下取景，把亮处放在中央", title: "冬林的光与影", src: "/media/ridge.jpg", ratio: 16 / 9,
    category: "山林", guide: "center", alt: "俯视积雪覆盖的针叶林，林间阴影从中心向外延伸",
    cue: "寻找一块被光照亮的纹理，把它放在画面中心，让周围的阴影自然向外延伸。",
    author: "invisiblepower", source: "https://www.pexels.com/photo/343219/",
    license: "CC0", licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
  },
  {
    rightsSource: "https://github.com/scikit-learn/scikit-learn/blob/1.5.2/sklearn/datasets/images/README.txt#L1-L8",
    id: "lake-pavilion", clue: "屋檐在左，湖面留在右侧", title: "给楼阁留一面湖", src: "/media/china.jpg", ratio: 640 / 427,
    category: "建筑", guide: "thirds", alt: "红色楼阁立在昆明湖旁，占据画面左侧，右半幅为湖面",
    cue: "把楼阁的中轴移到左侧三分线。保留屋檐轮廓，再把右侧留给水面或远景。",
    author: "danielbuechele", source: "https://www.flickr.com/photos/danielbuechele/6061409035/",
    license: "CC BY 2.0", licenseUrl: "https://creativecommons.org/licenses/by/2.0/",
  },
  {
    rightsSource: "https://github.com/GNOME/gnome-backgrounds/blob/3.38.0/AUTHORS#L43-L44",
    id: "shore-light", clue: "蹲低，让近处的浪占下半幅", preferredWindow: "sunset", title: "让夕阳落在浪尖", src: "/media/sea.jpg", ratio: 1280 / 853,
    category: "水岸", guide: "thirds", alt: "低机位拍摄近处的波浪，橙色夕阳位于画面右上方",
    cue: "蹲低到能看清近处浪尖的位置，将太阳放在右上交点。将近处浪尖留在下半幅，等波纹接住夕阳的反光。",
    author: "Sebastian Voortman", source: "https://www.pexels.com/photo/189349/",
    license: "CC0", licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
  },
  {
    id: "layers-in-ice", clue: "用湖面隔开近景与远山", title: "把远山放进三层风景", src: "/media/ice.jpg", ratio: 16 / 10,
    category: "山林", guide: "thirds", alt: "金色草地与木屋在近处，蓝色水面隔开远方的雪山",
    cue: "让屋顶或树梢落在下三分线附近。微移站位，让中间的水面隔开前景与远山，保留山脊上方的天空。",
    author: "Helena Bartošová", source: "https://github.com/GNOME/gnome-backgrounds/blob/3.26.0/backgrounds/Icescape.jpg",
    license: "CC BY-SA 3.0", licenseUrl: "https://creativecommons.org/licenses/by-sa/3.0/",
  },
  ...gallery,
].map(ref=>({...ref,subject:subjects[ref.id]}));
