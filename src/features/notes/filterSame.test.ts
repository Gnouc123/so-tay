import 'fake-indexeddb/auto';
import { expect, test } from 'vitest';
import { AppDb } from '../../data/db';
import { createRepo } from '../../data/repo';
import type { Note, NoteStub } from '../../data/types';
import { fold } from '../../lib/text';
import { createCache } from '../../sync/cache';
import { makeStub } from '../../sync/digest';
import { createSyncEngine } from '../../sync/engine';
import { FakeRemote } from '../../sync/fakeRemote';
import { filterNotes } from './filter';
import { testNote } from './testNote';

const WORDS = ('Đường đậu ĐỎ trứng gà mua chợ sữa họp báo cáo khách điện nước tiền nhà học Việt Nam ' +
  'ghi chú ngày mai rượu thuở quýt 2027 50% a+b').split(' ');
const FILES = ['Hóa đơn điện.pdf', 'ẢNH_01.jpg', 'hợp-đồng.docx'];
const LABELS = ['Gia đình', 'Công việc', 'đọc sau'];

/** Cách tìm không nhớ gì, để so với cách đang dùng. */
function slowFind(notes: (Note | NoteStub)[], text: string): string[] {
  const words = fold(text).split(/\s+/).filter(Boolean);
  return notes
    .filter((n) => {
      const body = 'stub' in n ? [n.snippet] : [n.body, ...n.items.map((i) => i.text)];
      const files = (n.attachments ?? []).map((a) => a.name);
      const all = fold([n.title, ...body, ...n.labels, ...files].join('\n'));
      return words.every((w) => all.includes(w));
    })
    .map((n) => n.id)
    .sort();
}

test('nhớ chữ đã bỏ dấu: 300 cụm từ ra đúng kết quả như khi không nhớ', () => {
  const pick = <T>(list: T[], i: number) => list[(i * 7919) % list.length]!;
  const words = (i: number, count: number) =>
    Array.from({ length: count }, (_, k) => pick(WORDS, i * 31 + k * k + k)).join(' ');
  const notes = Array.from({ length: 200 }, (_, i) => {
    const checklist = i % 5 === 0;
    const note = testNote({
      id: `n${i}`,
      title: words(i, 2),
      kind: checklist ? 'checklist' : 'text',
      body: checklist ? '' : words(i + 1, 3 + (i % 40)),
      items: checklist ? [{ id: 'i', text: words(i + 2, 3), done: false }] : [],
      labels: i % 3 === 0 ? [pick(LABELS, i)] : [],
      attachments: i % 4 === 0 ? [{ sha: `s${i}`, name: pick(FILES, i), type: 'x', size: 1 }] : [],
    });
    return i % 6 === 0 ? makeStub(note) : note;
  });
  const sources = [...WORDS, ...LABELS, ...FILES, 'khong co gi'];
  const queries = Array.from({ length: 300 }, (_, i) => {
    const whole = i % 4 === 0 ? `${pick(sources, i)} ${pick(WORDS, i + 9)}` : pick(sources, i);
    const typed = whole.slice(0, 1 + (i % whole.length));
    return i % 2 === 0 ? typed : fold(typed);
  });

  let hits = 0;
  for (const text of queries) {
    const found = filterNotes(notes, { text, view: 'active' }).others.map((n) => n.id).sort();
    expect(found, text).toEqual(slowFind(notes, text));
    hits += found.length;
  }
  expect(hits).toBeGreaterThan(0);
});

test('máy khác sửa rồi đồng bộ: tìm ra chữ mới, không ra chữ cũ, kể cả khi trùng updated_at', async () => {
  const db = new AppDb('filter-sync');
  const remote = new FakeRemote();
  const engine = createSyncEngine(db, remote, { sleep: () => Promise.resolve() });
  const cache = createCache(db, remote);
  const find = async (text: string) =>
    filterNotes(await cache.listNotes(), { text, view: 'active' }).others.map((n) => n.id);

  const old = await createRepo(db).putRow('notes', testNote({ body: 'Mua trứng' }));
  await engine.sync();
  expect(await find('trung')).toEqual(['n1']);

  for (const [updated_at, before, after] of [
    [old.updated_at, 'trung', 'đường'],
    [old.updated_at + 5, 'duong', 'sữa'],
  ] as const) {
    // Trùng `updated_at` thì bản có chuỗi JSON lớn hơn thắng, và "đ" đứng sau "t".
    const wins = { ...old, body: `Mua ${after}`, updated_at };
    remote.edit('notes/n1.json', `[\n${JSON.stringify(wins)}\n]\n`);
    await engine.sync();
    expect(await find(before)).toEqual([]);
    expect(await find(after)).toEqual(['n1']);
  }
  await db.delete();
});
