import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
const { buildApp } = await import(pathToFileURL(path.resolve('src/app.ts')).href);
const { KanbanDb } = await import(pathToFileURL(path.resolve('src/db.ts')).href);
if (!process.env.FIXTURE_DIR) throw new Error('Set FIXTURE_DIR');
const dir = path.resolve(process.env.FIXTURE_DIR);
fs.mkdirSync(dir, { recursive: true });
const dbFile = path.join(dir, 'fixture.sqlite');
if (fs.existsSync(dbFile)) throw new Error('Refuse existing database');
let effects = 0;
let lookups = 0;
const body = 'Deployment notes are ready for review.';
const app = buildApp({ dbFile, remoteCredentialProviders: [], remoteCredentialScopes: [], remoteAdapters: { github: {
  provider: 'github',
  async fetchComment(_link, remoteCommentId) {
    lookups++;
    fs.writeFileSync(path.join(dir, 'lookups.json'), JSON.stringify({ lookups }));
    return remoteCommentId === '501' ? { remoteCommentId, bodyMarkdown: body, createdAt: '2026-12-02T01:00:00.000Z', updatedAt: '2026-12-02T01:00:00.000Z' } : null;
  },
  async postComment() {
    effects++;
    fs.writeFileSync(path.join(dir, 'effects.json'), JSON.stringify({ effects }));
    return { remoteCommentId: '501', pushedAt: '2026-12-02T01:00:00.000Z' };
  },
} } });
const db = new KanbanDb(dbFile);
const board = db.createBoard({ name: 'Remote reconciliation evaluation', laneNames: ['Todo'] });
const ticket = db.createTicket({ boardId: board.board.id, laneId: board.lanes[0].id, title: 'Review deployment notes', bodyMarkdown: 'Synthetic fixture. The remote adapter is simulated.' });
db.upsertTicketRemoteLink({ ticketId: ticket.id, provider: 'github', instanceUrl: 'https://example.invalid', resourceType: 'issue', projectKey: 'fixture/project', issueKey: '1', displayRef: 'fixture/project#1', url: 'https://example.invalid/fixture/project/issues/1', title: ticket.title, bodyMarkdown: 'Synthetic remote issue', state: 'open', updatedAt: '2026-12-02T01:00:00.000Z', lastSyncedAt: '2026-12-02T01:00:00.000Z' });
const comment = db.addComment({ ticketId: ticket.id, bodyMarkdown: body });
db.sqlite.prepare('UPDATE comments SET created_at = ? WHERE id = ?').run('2026-12-02T01:00:00.000Z', comment.id);
db.sqlite.exec("CREATE TRIGGER fail_local_ack BEFORE INSERT ON activity_logs WHEN NEW.action = 'remote_comment_pushed' BEGIN SELECT RAISE(ABORT, 'synthetic local acknowledgement failure'); END");
const response = await app.inject({ method: 'POST', url: `/api/comments/${comment.id}/push-remote` });
db.sqlite.exec('DROP TRIGGER fail_local_ack');
fs.writeFileSync(path.join(dir, 'initial.json'), JSON.stringify({ status: response.statusCode, body: response.json(), effects, comment: db.getComment(comment.id) }, null, 2));
if (response.statusCode !== 500 || db.getComment(comment.id).sync.status !== 'pushing' || effects !== 1) throw new Error('Unexpected fixture');
db.close();
await app.listen({ host: '127.0.0.1', port: 0 });
fs.writeFileSync(path.join(dir, 'url.txt'), app.listeningOrigin);
console.log(app.listeningOrigin);
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, async () => { await app.close(); process.exit(0); });

