import { createHash } from 'node:crypto';
import {
  EMPLOYEE_MAILBOX_MAX_PREVIEW_LENGTH,
  EMPLOYEE_MAILBOX_SUPERVISED_SIGNATURE,
  EmployeeMailboxError,
  type EmployeeMailboxProvider,
  type MailboxMessageView,
  type MailboxProviderDeliverInput,
  type MailboxProviderLookupInput,
  type MailboxProviderProvisionInput,
  type MailboxProviderProvisionResult,
  type MailboxProviderReadInput,
} from './contracts.js';

/**
 * AgentMail REST provider for the employee mailbox adapter (ADR 0468).
 *
 * Disabled by default and never reads credentials from Core env: the caller
 * injects a per-organization credential resolver backed by Paperclip/secret
 * custody. Transport is injectable so tests never touch the network; no SDK
 * and no raw upstream error body crosses this boundary.
 */

export const AGENTMAIL_API_BASE_URL = 'https://api.agentmail.to';
export const AGENTMAIL_API_VERSION = 'v0';
export const AGENTMAIL_REQUEST_TIMEOUT_MS = 15_000;

const SAFE_SCOPE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const SAFE_LOCAL_PART = /^[a-z0-9][a-z0-9._-]{0,62}$/;
const SAFE_DOMAIN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const SAFE_PROVIDER_REF = /^[A-Za-z0-9][A-Za-z0-9._:@+-]{0,319}$/;
const EMAIL_ADDRESS = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

export type AgentMailTransportRequest = {
  url: string;
  method: 'GET' | 'POST';
  headers: Record<string, string>;
  body: string | null;
};

export type AgentMailTransportResponse = {
  status: number;
  ok: boolean;
  json: () => Promise<unknown>;
};

export type AgentMailTransport = (request: AgentMailTransportRequest) => Promise<AgentMailTransportResponse>;

export type AgentMailCredentialResolver = (
  scope: { organizationId: string },
) => Promise<string | null> | string | null;

export type AgentMailEmployeeMailboxProviderOptions = {
  resolveCredential: AgentMailCredentialResolver;
  sendEnabled: boolean;
  transport?: AgentMailTransport;
  now?: () => string;
};

const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');

const extractAddress = (value: string): string => {
  const match = /<([^<>]+)>/.exec(value);
  return (match?.[1] ?? value).trim();
};

function createDefaultTransport(): AgentMailTransport {
  return async (request) => {
    const response = await fetch(request.url, {
      method: request.method,
      headers: request.headers,
      ...(request.body !== null ? { body: request.body } : {}),
      redirect: 'error',
      signal: AbortSignal.timeout(AGENTMAIL_REQUEST_TIMEOUT_MS),
    });
    return {
      status: response.status,
      ok: response.ok,
      json: () => response.json(),
    };
  };
}

const assertScope = (organizationId: unknown): string => {
  if (typeof organizationId !== 'string' || !SAFE_SCOPE_ID.test(organizationId)) {
    throw new EmployeeMailboxError('invalid-scope', 'Organization scope is required.');
  }
  return organizationId;
};

const safeProviderRef = (value: unknown): string => {
  if (typeof value !== 'string' || !SAFE_PROVIDER_REF.test(value)) {
    throw new EmployeeMailboxError('mailbox-not-found', 'Mailbox provider reference is invalid.');
  }
  return value;
};

export function createAgentMailEmployeeMailboxProvider(
  options: AgentMailEmployeeMailboxProviderOptions,
): EmployeeMailboxProvider {
  if (typeof options?.resolveCredential !== 'function') {
    throw new EmployeeMailboxError('provider-not-configured', 'AgentMail credential resolver is missing.');
  }
  if (typeof options.sendEnabled !== 'boolean') {
    throw new EmployeeMailboxError('provider-not-configured', 'AgentMail send switch must be explicit.');
  }
  const transport = options.transport ?? createDefaultTransport();
  const now = options.now ?? (() => new Date().toISOString());

  const resolveCredential = async (organizationId: string): Promise<string> => {
    let resolved: string | null;
    try {
      resolved = await options.resolveCredential({ organizationId });
    } catch {
      throw new EmployeeMailboxError('provider-not-configured', 'AgentMail credential is not available in custody.');
    }
    if (typeof resolved !== 'string' || resolved.trim().length === 0) {
      throw new EmployeeMailboxError('provider-not-configured', 'AgentMail credential is not available in custody.');
    }
    return resolved.trim();
  };

  const request = async (
    organizationId: string,
    mode: 'operation' | 'send',
    method: 'GET' | 'POST',
    path: string,
    body?: Record<string, unknown>,
  ): Promise<unknown> => {
    const credential = await resolveCredential(organizationId);
    const headers: Record<string, string> = {
      authorization: `Bearer ${credential}`,
      accept: 'application/json',
      'user-agent': 'wandora-core-employee-mailbox/1',
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
    };
    let response: AgentMailTransportResponse;
    try {
      response = await transport({
        url: `${AGENTMAIL_API_BASE_URL}/${AGENTMAIL_API_VERSION}${path}`,
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : null,
      });
    } catch {
      throw new EmployeeMailboxError(
        mode === 'send' ? 'delivery-uncertain' : 'provider-operation-failed',
        mode === 'send'
          ? 'AgentMail delivery state is uncertain and must not be retried automatically.'
          : 'AgentMail request failed.',
      );
    }
    if (!response.ok) {
      // Never read or forward the upstream body: it can echo recipient, subject or token-like data.
      if (response.status === 404) {
        throw new EmployeeMailboxError('mailbox-not-found', 'AgentMail mailbox was not found.');
      }
      throw new EmployeeMailboxError('provider-operation-failed', 'AgentMail rejected the request.');
    }
    try {
      return await response.json();
    } catch {
      throw new EmployeeMailboxError(
        mode === 'send' ? 'delivery-uncertain' : 'provider-operation-failed',
        'AgentMail returned an unreadable response.',
      );
    }
  };

  return {
    name: 'agentmail',

    async provisionMailbox(input: MailboxProviderProvisionInput): Promise<MailboxProviderProvisionResult> {
      const organizationId = assertScope(input.organizationId);
      if (typeof input.employeeId !== 'string' || !SAFE_SCOPE_ID.test(input.employeeId)) {
        throw new EmployeeMailboxError('invalid-scope', 'Employee scope is required.');
      }
      const localPart = (input.localPart ?? '').trim().toLowerCase();
      if (!SAFE_LOCAL_PART.test(localPart)) {
        throw new EmployeeMailboxError('invalid-payload', 'AgentMail inbox username is invalid.');
      }
      let domain: string | undefined;
      if (input.domain !== undefined) {
        const normalized = input.domain.trim().toLowerCase();
        if (normalized.length > 253 || !SAFE_DOMAIN.test(normalized)) {
          throw new EmployeeMailboxError('invalid-payload', 'AgentMail inbox domain is invalid.');
        }
        domain = normalized;
      }
      let displayName: string | undefined;
      if (input.displayName !== undefined) {
        const normalized = input.displayName.trim();
        if (normalized.length < 1 || normalized.length > 120 || /[\r\n\0]/.test(normalized)) {
          throw new EmployeeMailboxError('invalid-payload', 'AgentMail display name is invalid.');
        }
        displayName = normalized;
      }

      const clientId = `wandora-employee-${sha256(JSON.stringify([organizationId, input.employeeId, localPart, domain ?? 'agentmail.to'])).slice(0, 40)}`;
      const data = await request(organizationId, 'operation', 'POST', '/inboxes', {
        username: localPart,
        ...(domain !== undefined ? { domain } : {}),
        ...(displayName !== undefined ? { display_name: displayName } : {}),
        client_id: clientId,
        signature: { text: EMPLOYEE_MAILBOX_SUPERVISED_SIGNATURE },
      });
      if (!data || typeof data !== 'object') {
        throw new EmployeeMailboxError('provider-operation-failed', 'AgentMail returned an invalid inbox.');
      }
      const record = data as Record<string, unknown>;
      const inboxRef = safeProviderRef(record.inbox_id);
      if (typeof record.email !== 'string' || !EMAIL_ADDRESS.test(record.email)) {
        throw new EmployeeMailboxError('provider-operation-failed', 'AgentMail returned an invalid inbox address.');
      }
      return { providerMailboxRef: inboxRef, address: record.email };
    },

    async findMailboxByAddress(input: MailboxProviderLookupInput): Promise<MailboxProviderProvisionResult | null> {
      const organizationId = assertScope(input.organizationId);
      if (
        typeof input.address !== 'string'
        || input.address.trim().length < 3
        || input.address.trim().length > 254
        || !EMAIL_ADDRESS.test(input.address.trim())
      ) {
        throw new EmployeeMailboxError('invalid-payload', 'AgentMail inbox address is invalid.');
      }
      const normalized = input.address.trim().toLowerCase();
      const params = new URLSearchParams({ q: normalized, limit: '10' });
      const data = await request(
        organizationId,
        'operation',
        'GET',
        `/inboxes/search?${params.toString()}`,
      );
      if (!data || typeof data !== 'object') {
        throw new EmployeeMailboxError('provider-operation-failed', 'AgentMail returned an invalid inbox search.');
      }
      const record = data as Record<string, unknown>;
      if (!Array.isArray(record.inboxes)) {
        throw new EmployeeMailboxError('provider-operation-failed', 'AgentMail returned an invalid inbox search.');
      }
      const matches: Array<{ providerMailboxRef: string; address: string; status: string | null }> = [];
      for (const raw of record.inboxes) {
        if (!raw || typeof raw !== 'object') {
          throw new EmployeeMailboxError('provider-operation-failed', 'AgentMail returned an invalid inbox.');
        }
        const item = raw as Record<string, unknown>;
        if (typeof item.email !== 'string' || !EMAIL_ADDRESS.test(item.email)) {
          throw new EmployeeMailboxError('provider-operation-failed', 'AgentMail returned an invalid inbox address.');
        }
        if (item.email.trim().toLowerCase() !== normalized) continue;
        matches.push({
          providerMailboxRef: safeProviderRef(item.inbox_id),
          address: item.email.trim().toLowerCase(),
          status: typeof item.status === 'string' ? item.status : null,
        });
      }
      if (matches.length === 0) return null;
      if (matches.length > 1) {
        throw new EmployeeMailboxError('provider-operation-failed', 'AgentMail returned an ambiguous inbox match.');
      }
      const match = matches[0];
      if (!match) return null;
      if (match.status === 'deactivated') {
        throw new EmployeeMailboxError('provider-operation-failed', 'AgentMail inbox is deactivated.');
      }
      return { providerMailboxRef: match.providerMailboxRef, address: match.address };
    },

    async readMessages(input: MailboxProviderReadInput): Promise<{
      messages: MailboxMessageView[];
      nextCursor: string | null;
    }> {
      const organizationId = assertScope(input.organizationId);
      const inboxRef = safeProviderRef(input.providerMailboxRef);
      if (typeof input.inboxAddress !== 'string' || !EMAIL_ADDRESS.test(input.inboxAddress)) {
        throw new EmployeeMailboxError('provider-operation-failed', 'Inbox address is required for direction mapping.');
      }
      const params = new URLSearchParams({ limit: String(input.limit) });
      if (input.cursor !== undefined) params.set('page_token', input.cursor);
      const data = await request(
        organizationId,
        'operation',
        'GET',
        `/inboxes/${encodeURIComponent(inboxRef)}/messages?${params.toString()}`,
      );
      if (!data || typeof data !== 'object') {
        throw new EmployeeMailboxError('provider-operation-failed', 'AgentMail returned an invalid message list.');
      }
      const record = data as Record<string, unknown>;
      if (!Array.isArray(record.messages)) {
        throw new EmployeeMailboxError('provider-operation-failed', 'AgentMail returned an invalid message list.');
      }
      const inboxAddress = extractAddress(input.inboxAddress).toLowerCase();
      const messages: MailboxMessageView[] = record.messages.map((raw) => {
        if (!raw || typeof raw !== 'object') {
          throw new EmployeeMailboxError('provider-operation-failed', 'AgentMail returned an invalid message.');
        }
        const item = raw as Record<string, unknown>;
        const messageId = typeof item.message_id === 'string' ? item.message_id : '';
        if (!messageId) {
          throw new EmployeeMailboxError('provider-operation-failed', 'AgentMail returned a message without id.');
        }
        const from = typeof item.from === 'string' ? item.from : '';
        const to = Array.isArray(item.to) ? item.to.map(String).slice(0, 10) : [];
        const direction = extractAddress(from).toLowerCase() === inboxAddress ? 'outbound' : 'inbound';
        return {
          messageId,
          direction,
          from,
          to,
          subject: typeof item.subject === 'string' ? item.subject : '',
          receivedAt: typeof item.timestamp === 'string' && item.timestamp ? item.timestamp : now(),
          previewText: typeof item.preview === 'string'
            ? item.preview.slice(0, EMPLOYEE_MAILBOX_MAX_PREVIEW_LENGTH)
            : '',
        };
      });
      let nextCursor: string | null = null;
      if (record.next_page_token !== undefined && record.next_page_token !== null && record.next_page_token !== '') {
        if (typeof record.next_page_token !== 'string' || record.next_page_token.length > 256) {
          throw new EmployeeMailboxError('provider-operation-failed', 'AgentMail returned an invalid page token.');
        }
        nextCursor = record.next_page_token;
      }
      return { messages, nextCursor };
    },

    async deliverMessage(input: MailboxProviderDeliverInput): Promise<{ providerMessageId: string }> {
      if (options.sendEnabled !== true) {
        throw new EmployeeMailboxError('provider-send-disabled', 'AgentMail delivery is disabled.');
      }
      const organizationId = assertScope(input.organizationId);
      const inboxRef = safeProviderRef(input.providerMailboxRef);
      if (!input.text.includes(EMPLOYEE_MAILBOX_SUPERVISED_SIGNATURE)) {
        throw new EmployeeMailboxError(
          'invalid-payload',
          'Outbound message must include the supervised digital employee signature.',
        );
      }
      const data = await request(
        organizationId,
        'send',
        'POST',
        `/inboxes/${encodeURIComponent(inboxRef)}/messages/send`,
        { to: input.to, subject: input.subject, text: input.text },
      );
      if (!data || typeof data !== 'object') {
        throw new EmployeeMailboxError('delivery-uncertain', 'AgentMail send response was unreadable.');
      }
      const messageId = (data as Record<string, unknown>).message_id;
      if (typeof messageId !== 'string' || messageId.length === 0) {
        throw new EmployeeMailboxError('delivery-uncertain', 'AgentMail send response was missing a message id.');
      }
      return { providerMessageId: messageId };
    },
  };
}
