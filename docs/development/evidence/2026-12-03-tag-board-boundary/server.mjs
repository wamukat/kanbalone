import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const { buildApp } = await import(pathToFileURL(path.resolve('src/app.ts')).href);
const { KanbanDb } = await import(pathToFileURL(path.resolve('src/db.ts')).href);
if (!process.env.FIXTURE_DIR) throw new Error('Set FIXTURE_DIR to a new temporary directory');
const dir = path.resolve(process.env.FIXTURE_DIR);
fs.mkdirSync(dir, { recursive: true });
const file = path.join(dir, 'fixture.sqlite');
if (fs.existsSync(file)) throw new Error('Refuse to reuse a database');
const db = new KanbanDb(file);
const local = db.createBoard({ name: 'Tag ownership evaluation', laneNames: ['Todo'] });
const other = db.createBoard({ name: 'Other board', laneNames: ['Todo'] });
const tag = db.createTag({ boardId: local.board.id, name: 'Release', color: '#2563eb' });
const foreign = db.createTag({ boardId: other.board.id, name: 'External review', color: '#d97706' });
const ticket = db.createTicket({ boardId: local.board.id, laneId: local.lanes[0].id, title: 'Review deployment checklist', bodyMarkdown: 'Synthetic evaluation fixture. Preserve tag reasons during ordinary edits.', tagIds: [tag.id] });
db.setTicketTagReason({ ticketId: ticket.id, tagId: tag.id, reason: 'Keep local release evidence', details: null, reasonCommentId: null });
db.sqlite.prepare('INSERT INTO ticket_tags (ticket_id,tag_id) VALUES (?,?)').run(ticket.id, foreign.id);
db.sqlite.prepare('INSERT INTO ticket_tag_reasons (ticket_id,tag_id,reason,attached_at,updated_at) VALUES (?,?,?,?,?)').run(ticket.id, foreign.id, 'Preserve foreign review evidence', '2026-12-02T01:00:00.000Z', '2026-12-02T01:00:00.000Z');
db.close();
const app = buildApp({ dbFile: file, remoteAdapters: {}, remoteCredentialProviders: [], remoteCredentialScopes: [] });
await app.listen({ host: '127.0.0.1', port: 0 });
console.log(JSON.stringify({ origin: app.listeningOrigin, dbFile: file, ticketId: ticket.id }));
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, async () => {
  app.server.closeAllConnections();
  await app.close();
  process.exit(0);
});
