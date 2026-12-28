import assert from 'node:assert/strict';
import test from 'node:test';
import {
  PaperclipApprovalsClientError,
  createPaperclipApprovalsClient,
} from '../src/supervision/paperclip-approvals.js';

const COMPANY = '11111111-1111-4111-8111-111111111111';
const APPROVAL = '70000000-0000-0000-0000-0000000000a1';
const ACTION = '80000000-0000-0000-0000-0000000000a1';
const TOKEN = 'synthetic-operator-token-never-echoed';
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

test('client calls only the canonical private Paperclip routes with bearer auth and bounded JSON bodies', async () => {
  const seen: Array<{ method: string; path: string; auth: string | undefined; body: unknown }> = [];
  const fetchImpl = async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    seen.push({
      method: String(init?.method),
      path: url.pathname + url.search,
      auth: new Headers(init?.headers).get('authorization') ?? undefined,
      body: init?.body ? JSON.parse(String(init.body)) : null,
    });
    if (url.pathname.endsWith('/approvals')) return json([{ id: APPROVAL }]);
    if (url.pathname.endsWith('/tools/action-requests')) return json({ actionRequests: [{ request: { id: ACTION } }] });
    if (url.pathname === '/api/tool-gateway/audit') return json({ events: [] });
    if (url.pathname.startsWith('/api/tool-gateway/action-requests/')) return json({ status: 'executed' });
    return json({ id: APPROVAL, status: 'pending' });
  };
  const client = createPaperclipApprovalsClient({
    apiBase: 'http://wandora-paperclip:3100/', operatorToken: TOKEN, fetchImpl,
  });

  assert.deepEqual(await client.listPendingApprovals(COMPANY), [{ id: APPROVAL }]);
  assert.deepEqual(await client.listPendingActionRequests(COMPANY), [{ request: { id: ACTION } }]);
  assert.deepEqual(await client.listApprovalAudit(COMPANY), []);
  await client.getApproval(APPROVAL);
  await client.approveApproval(APPROVAL);
  await client.rejectApproval(APPROVAL);
  assert.deepEqual(await client.approveActionRequest(COMPANY, ACTION), { status: 'executed' });
  assert.deepEqual(await client.declineActionRequest(COMPANY, ACTION), { status: 'executed' });

  assert.deepEqual(seen.map((call) => [call.method, call.path]), [
    ['GET', `/api/companies/${COMPANY}/approvals?status=pending`],
    ['GET', `/api/companies/${COMPANY}/tools/action-requests?status=pending`],
    ['GET', `/api/tool-gateway/audit?companyId=${COMPANY}&outcome=asked_first&limit=100&window=all`],
    ['GET', `/api/approvals/${APPROVAL}`],
    ['POST', `/api/approvals/${APPROVAL}/approve`],
    ['POST', `/api/approvals/${APPROVAL}/reject`],
    ['POST', `/api/tool-gateway/action-requests/${ACTION}/approve`],
    ['POST', `/api/tool-gateway/action-requests/${ACTION}/decline`],
  ]);
  assert.ok(seen.every((call) => call.auth === `Bearer ${TOKEN}`));
  assert.deepEqual(seen[6]?.body, { companyId: COMPANY });
  assert.deepEqual(seen[7]?.body, { companyId: COMPANY });
});

test('client maps auth, missing, conflict, invalid-response and network failures without leaking the token', async () => {
  const make = (fetchImpl: typeof fetch) => createPaperclipApprovalsClient({
    apiBase: 'http://wandora-paperclip:3100', operatorToken: TOKEN, fetchImpl,
  });
  for (const [status, code] of [[401, 'auth-failed'], [403, 'auth-failed'], [404, 'not-found'], [409, 'conflict'], [500, 'unavailable']] as const) {
    await assert.rejects(
      () => make(async () => json({ error: 'denied' }, status)).getApproval(APPROVAL),
      (error) => {
        assert.ok(error instanceof PaperclipApprovalsClientError);
        assert.equal(error.code, code);
        assert.equal(error.message.includes(TOKEN), false);
        return true;
      },
    );
  }
  await assert.rejects(
    () => make(async () => { throw new Error(`network ${TOKEN}`); }).getApproval(APPROVAL),
    (error) => error instanceof PaperclipApprovalsClientError && error.code === 'unavailable',
  );
  await assert.rejects(
    () => make(async () => json({ not: 'array' })).listPendingApprovals(COMPANY),
    (error) => error instanceof PaperclipApprovalsClientError && error.code === 'invalid-response',
  );
  await assert.rejects(
    () => make(async () => json({ actionRequests: 'bad' })).listPendingActionRequests(COMPANY),
    (error) => error instanceof PaperclipApprovalsClientError && error.code === 'invalid-response',
  );
  await assert.rejects(
    () => make(async () => json({ events: 'bad' })).listApprovalAudit(COMPANY),
    (error) => error instanceof PaperclipApprovalsClientError && error.code === 'invalid-response',
  );
  await assert.rejects(
    () => make(async () => json({ status: 42 })).approveActionRequest(COMPANY, ACTION),
    (error) => error instanceof PaperclipApprovalsClientError && error.code === 'invalid-response',
  );
});
