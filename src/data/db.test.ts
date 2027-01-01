import 'fake-indexeddb/auto';
import { Dexie } from 'dexie';
import { expect, test } from 'vitest';
import { createSyncEngine } from '../sync/engine';
import { FakeRemote } from '../sync/fakeRemote';
import { gitBlobSha } from '../sync/codec';
import { AppDb } from './db';
import { unsentCount } from './unsent';

test('kho bản 2 đang có việc chờ gửi: lên bản 3 không mất gì và vẫn gửi đủ', async () => {
  const data = new Uint8Array([1, 2, 3]);
  const sha = await gitBlobSha(data);
  const note = {
    id: 'n1', kind: 'text', title: 'Đi chợ', body: 'Gạo', items: [], color: 'none', labels: [],
    pinned: false, archived: false, created_at: 1, updated_at: 2, deleted_at: null,
    attachments: [{ sha, name: 'a.png', type: 'image/png', size: 3 }],
  };
  const old = new Dexie('len-ban-3');
  // Đúng như `db.ts` của bản 2.0.0.
  old.version(1).stores({
    categories: 'id', budgets: 'id', transactions: 'id, occurred_on, category_id, bucket',
    notes: 'id, updated_at', outbox: '[table+id]', history: 'hid, [table+row_id+saved_at], saved_at',
    files: 'path', conflicts: 'path', stubs: 'id, updated_at', months: '[path+month], month', meta: 'key',
  });
  old.version(2).stores({ attachments: 'sha, pending, last_used_at' });
  await old.table('notes').add(note);
  await old.table('outbox').add({ table: 'notes', id: 'n1' });
  await old.table('attachments').add({ sha, data, pending: 1, last_used_at: 5 });
  await old.table('meta').add({ key: 'connection', value: 'giữ' });
  old.close();

  const db = new AppDb('len-ban-3');
  expect(await db.notes.toArray()).toEqual([note]);
  expect(await db.attachments.toArray()).toEqual([{ sha, data, pending: 1, last_used_at: 5 }]);
  expect(await db.meta.get('connection')).toMatchObject({ value: 'giữ' });
  expect(await unsentCount(db)).toBe(2);
  expect(await db.thumbs.count()).toBe(0);

  // Ảnh thu nhỏ không tính là chờ gửi và không lên GitHub.
  await db.thumbs.put({ sha, data: new Uint8Array([9]), type: 'image/png' });
  expect(await unsentCount(db)).toBe(2);
  const remote = new FakeRemote();
  await createSyncEngine(db, remote).sync();
  expect(await unsentCount(db)).toBe(0);
  expect([...remote.files.keys()].sort()).toEqual(['README.md', `attachments/${sha}`, 'meta.json', 'notes/n1.json']);
  expect([...remote.binaries.values()]).toEqual([data]);
  await db.delete();
});
