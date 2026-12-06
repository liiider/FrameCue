import assert from 'node:assert/strict';

// Unsaved pixels stay in the mounted camera; browser history holds an entry ID.
export async function verifyReviewHistory(context,origin,image){
  const page=await context.newPage();
  const entry=page.locator('.view-stage');
  const preview=page.locator('.review [data-preview="photo"]');
  const adjust=page.locator('.view-stage canvas.still');
  const back=()=>page.goBack({waitUntil:'commit'});
  const forward=()=>page.goForward({waitUntil:'commit'});
  async function take(){
    await page.locator('#image-pick').setInputFiles(image);
    await adjust.waitFor();
    await page.locator('[data-c="capture"]').click();
    await preview.waitFor();
  }
  try{
    await page.goto(origin+'/#refs');
    await page.locator('.gallery-grid .reference-card').first().click();
    const referenceURL=page.url();
    await page.locator('[data-go^="follow/"]').click();
    await entry.waitFor();
    const cameraURL=page.url();
    await take();
    const original=await preview.getAttribute('src');
    await back();
    await adjust.waitFor();
    assert.equal(page.url(),cameraURL);
    await forward();
    await preview.waitFor();
    assert.equal(await preview.getAttribute('src'),original,'forward returns the same captured pixels');
    await page.locator('[data-c="back"]').click();
    await adjust.waitFor();
    await forward();
    await preview.waitFor();
    await page.locator('[data-c="save"]').click();
    await page.waitForURL('**/#photo/**');
    const savedURL=page.url();
    await back();
    await entry.waitFor();
    assert.equal(page.url(),cameraURL);
    assert.equal(await preview.count(),0,'saving replaces the transient preview entry');
    await forward();
    await page.waitForURL(savedURL);
    await page.locator('[data-action="export"]').waitFor();
    await back();
    await entry.waitFor();
    await take();
    await page.reload();
    await entry.waitFor();
    assert.equal(await preview.count(),0,'reloading a transient entry shows a working camera');
    await back();
    await page.waitForURL(referenceURL);
    console.log('PASS browser Back and Forward, on-screen Back, saving and refreshing an unsaved camera preview');
  }finally{await page.close();}
}
