import type { StudioMedia } from '../../types/emoji';

// Keep the text editable. A transparent source can use the usual project
// format, including when opened from a saved .slackshark file.
export async function createTextSource(): Promise<StudioMedia> {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 512;
  const data = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('文字の作成に失敗しました。')));
  });
  const fileName = 'stamp.png';
  return {
    textOnly: true, canvas, width: 512, height: 512, fileName, baseName: 'stamp', format: 'png',
    sourceFile: new File([data], fileName, { type: 'image/png' }),
  };
}
