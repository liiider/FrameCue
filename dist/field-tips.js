// Suggested starting points for the six reference compositions. These are not
// EXIF readings, and exposure is set from the user's own scene.
const settings={
 'sunset-pier':{lens:'用 1× 主摄，站在栈桥中线。',exposure:'点按亮部附近，适当下拉曝光，直到晚霞恢复层次。',approach:'先对齐地平线，让桥边从下方两角进入。'},
 'street-portrait':{lens:'先用 1×；空间够大时退后，用 2× 单独取人物。',exposure:'点按靠近镜头的眼睛，以脸部亮度为准。',approach:'给目光前方留空间，等表情和手势出现再拍。'},
 'winter-forest':{lens:'用 1× 寻找能填满画面的纹理。',exposure:'对焦雪面边缘；雪发灰时稍提亮，保留最亮处纹理。',approach:'从已有的高处向下取景，把明暗转折放在中心。'},
 'lake-pavilion':{lens:'先用 1× 收完整屋檐和倒影。',exposure:'点按楼阁亮面，压住水面耀眼的反光。',approach:'沿岸左右移动，让楼阁与背景树线错开。'},
 'shore-light':{lens:'用 1×，降低机位让浪纹进入画面下缘。',exposure:'轻压曝光保留夕阳颜色，等浪尖接到光再按快门。',approach:'保持地平线水平，连续拍几次比较浪形。'},
 'layers-in-ice':{lens:'先用 1× 排列前、中、远三层；山脊太小时再试 2×。',exposure:'点按雪山附近的亮面，以雪脊还有细节为准。',approach:'左右移动，让屋顶和山脊之间留出水面。'}
};
export const settingsFor=id=>settings[id];
