import { useEffect, useState } from 'react';
import { useSession } from '../../app/sessionContext';
import type { AppDb } from '../../data/db';
import type { Attachment } from '../../data/types';
import { drawScaled } from './addFiles';

const THUMB_SIDE = 480;
/** GIF, WebP, AVIF có thể là ảnh động, thu nhỏ thì đứng hình, nên vẫn dùng ảnh gốc. */
const canShrink = (type: string) => /^image\/(jpeg|png|bmp)$/.test(type);

/** Mỗi lúc chỉ tạo một ảnh, để cuộn không khựng. */
let queue: Promise<void> = Promise.resolve();

async function makeThumb(db: AppDb, sha: string, file: File): Promise<void> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, THUMB_SIDE / Math.max(bitmap.width, bitmap.height));
  // JPEG không có phần trong suốt, nên các loại khác thu nhỏ thành PNG.
  const type = file.type === 'image/jpeg' ? file.type : 'image/png';
  const small = scale < 1 ? await drawScaled(bitmap, scale, type) : file;
  if (!small) return;
  const data = new Uint8Array(await small.arrayBuffer());
  await db.thumbs.put({ sha, data, type: small.type });
}

/**
 * Địa chỉ tạm của ảnh để hiện trên thẻ. Chưa có ảnh thu nhỏ thì dùng ảnh gốc, rồi tạo sẵn cho lần sau.
 * Dùng ảnh thu nhỏ thì ảnh gốc không tính là vừa mở, để vẫn được dọn khỏi máy.
 */
export function useThumbnail({ sha, name, type }: Attachment, wanted: boolean): string | undefined {
  const { cache, db } = useSession();
  const [url, setUrl] = useState<string>();

  useEffect(() => {
    if (!wanted) return;
    let closed = false;
    let made: string | undefined;
    const show = (file: Blob) => {
      made = URL.createObjectURL(file);
      setUrl(made);
    };

    void (async () => {
      const thumb = canShrink(type) ? await db.thumbs.get(sha).catch(() => undefined) : undefined;
      if (closed) return;
      if (thumb) return show(new Blob([thumb.data], { type: thumb.type }));

      const original = await cache.openAttachment(sha);
      if (closed || original.state !== 'ready') return;
      const file = new File([original.value], name, { type });
      show(file);
      if (!canShrink(type)) return;
      // Ảnh hỏng hay máy đầy thì thôi, lần sau vẫn hiện bằng ảnh gốc.
      queue = queue.then(() => (closed ? undefined : makeThumb(db, sha, file))).catch(() => {});
    })();
    return () => {
      closed = true;
      if (made) URL.revokeObjectURL(made);
    };
  }, [cache, db, sha, name, type, wanted]);

  return url;
}
