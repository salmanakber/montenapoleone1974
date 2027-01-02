import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  Eye,
  KeyRound,
  Mail,
  RefreshCw,
  Send,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import type {
  ApiCredentialItem,
  ApiCredentialKey,
  EmailLogRecord,
  GatewayVerificationResult,
  RegionCode,
} from '../types.ts';

export const EmailsResendPanel: React.FC<{
  authToken: string;
}> = ({ authToken }) => {
  const [emails, setEmails] = useState<EmailLogRecord[]>([]);
  const [resendInfo, setResendInfo] = useState<{ configured: boolean; label: string }>({
    configured: false,
    label: 'Resend Transactional Email',
  });
  const [resendStatus, setResendStatus] = useState<{
    configured: boolean;
    canSend: boolean;
    domain: string | null;
    domainStatus: string | null;
    message: string;
    missingRecords: Array<{ type: string; name: string; value: string; status: string }>;
  } | null>(null);
  const [verifyingDomain, setVerifyingDomain] = useState(false);
  const [testTo, setTestTo] = useState('');
  const [testRegion, setTestRegion] = useState<RegionCode>('no');
  const [testType, setTestType] = useState<'order_confirmation' | 'shipping_tracking' | 'review_request'>(
    'order_confirmation'
  );
  const [sending, setSending] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [previewEmail, setPreviewEmail] = useState<EmailLogRecord | null>(null);
  const [alertEmails, setAlertEmails] = useState<string[]>([]);
  const [alertEmailDraft, setAlertEmailDraft] = useState('');
  const [alertEmailBusy, setAlertEmailBusy] = useState(false);
  const [alertEmailFeedback, setAlertEmailFeedback] = useState<string | null>(null);
  const [emailPage, setEmailPage] = useState(1);
  const [emailPageSize, setEmailPageSize] = useState<10 | 20 | 50>(20);
  const [emailTotal, setEmailTotal] = useState(0);
  const [emailTotalPages, setEmailTotalPages] = useState(1);
  const [selectedEmailIds, setSelectedEmailIds] = useState<number[]>([]);
  const [emailDeleteBusy, setEmailDeleteBusy] = useState(false);

  const loadEmails = useCallback(async () => {
    const params = new URLSearchParams({
      page: String(emailPage),
      pageSize: String(emailPageSize),
    });
    const res = await fetch(`/api/admin/emails?${params.toString()}`, {
      headers: { Authorization: `Bearer ${authToken}` },
    });
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data.emails)) setEmails(data.emails);
      if (data.resend) setResendInfo(data.resend);
      if (data.resendStatus) setResendStatus(data.resendStatus);
      const nextTotal = Number(data.total);
      const nextTotalPages = Number(data.totalPages);
      const nextPage = Number(data.page);
      if (Number.isFinite(nextTotal)) setEmailTotal(nextTotal);
      if (Number.isFinite(nextTotalPages) && nextTotalPages > 0) setEmailTotalPages(nextTotalPages);
      if (Number.isFinite(nextPage) && nextPage > 0 && nextPage !== emailPage) setEmailPage(nextPage);
      setSelectedEmailIds((prev) =>
        prev.filter((id) => Array.isArray(data.emails) && data.emails.some((em: EmailLogRecord) => em.id === id))
      );
    }
  }, [authToken, emailPage, emailPageSize]);

  const loadAlertEmails = useCallback(async () => {
    const res = await fetch('/api/admin/emails/order-alerts', {
      headers: { Authorization: `Bearer ${authToken}` },
    });
    if (!res.ok) return;
    const data = await res.json();
    if (Array.isArray(data.emails)) setAlertEmails(data.emails);
  }, [authToken]);

  useEffect(() => {
    loadEmails();
    loadAlertEmails();
  }, [loadEmails, loadAlertEmails]);

  const saveAlertEmails = async (nextEmails: string[]) => {
    setAlertEmailBusy(true);
    setAlertEmailFeedback(null);
    try {
      const res = await fetch('/api/admin/emails/order-alerts', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ emails: nextEmails }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setAlertEmailFeedback(data.error || 'Could not save the new-order email list.');
        return false;
      }
      if (Array.isArray(data.emails)) setAlertEmails(data.emails);
      setAlertEmailFeedback('Alert email list saved.');
      return true;
    } catch {
      setAlertEmailFeedback('Network error saving the new-order email list.');
      return false;
    } finally {
      setAlertEmailBusy(false);
    }
  };

  const handleAddAlertEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    const email = alertEmailDraft.trim().toLowerCase();
    if (!email) return;
    if (alertEmails.includes(email)) {
      setAlertEmailFeedback(`${email} is already on the alert list.`);
      return;
    }
    const saved = await saveAlertEmails([...alertEmails, email]);
    if (saved) setAlertEmailDraft('');
  };

  const handleSendTest = async (e: React.FormEvent) => {
    e.preventDefault();
    setSending(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/admin/emails/test', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          to: testTo.trim(),
          regionCode: testRegion,
          templateType: testType,
        }),
      });
      const data = await res.json();
      if (res.ok && data.emailLog) {
        const detail = data.emailLog.errorMessage ? ` — ${data.emailLog.errorMessage}` : '';
        setFeedback(
          data.emailLog.status === 'sent'
            ? `Dispatched ${testType.replace('_', ' ')} (${testRegion.toUpperCase()}).`
            : `Test ${testType.replace('_', ' ')} (${testRegion.toUpperCase()}) ${data.emailLog.status}${detail}`
        );
        setEmailPage(1);
        if (emailPage === 1) await loadEmails();
      } else {
        setFeedback(data.error || 'Could not dispatch test email.');
      }
    } finally {
      setSending(false);
    }
  };

  const handleVerifyDomain = async () => {
    setVerifyingDomain(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/admin/emails/resend-domain-verify', {
        method: 'POST',
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const data = await res.json();
      if (data.resendStatus) setResendStatus(data.resendStatus);
      setFeedback(data.resendStatus?.message || data.error || 'Could not verify the Resend domain.');
    } catch {
      setFeedback('Network error while verifying the Resend domain.');
    } finally {
      setVerifyingDomain(false);
    }
  };

  const deleteEmailLogs = async (ids: number[]) => {
    if (ids.length === 0 || emailDeleteBusy) return;
    const label = ids.length === 1 ? 'this sent email log' : `${ids.length} selected sent email logs`;
    if (!window.confirm(`Delete ${label}? This cannot be undone.`)) return;
    setEmailDeleteBusy(true);
    setFeedback(null);
    try {
      const res =
        ids.length === 1
          ? await fetch(`/api/admin/emails/${ids[0]}`, {
              method: 'DELETE',
              headers: { Authorization: `Bearer ${authToken}` },
            })
          : await fetch('/api/admin/emails/bulk-delete', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${authToken}`,
              },
              body: JSON.stringify({ ids }),
            });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback(data.error || 'Could not delete the email log.');
        return;
      }
      if (previewEmail && ids.includes(previewEmail.id)) setPreviewEmail(null);
      setSelectedEmailIds((prev) => prev.filter((id) => !ids.includes(id)));
      const remainingOnPage = emails.filter((em) => !ids.includes(em.id)).length;
      if (remainingOnPage === 0 && emailPage > 1) {
        setEmailPage((page) => Math.max(1, page - 1));
      } else {
        await loadEmails();
      }
      setFeedback(ids.length === 1 ? 'Sent email log deleted.' : `${data.deleted || ids.length} sent email logs deleted.`);
    } catch {
      setFeedback('Network error deleting the email log.');
    } finally {
      setEmailDeleteBusy(false);
    }
  };

  return (
    <div className="space-y-6 text-xs">
      <div className="border-b border-neutral-200 pb-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-base font-semibold uppercase tracking-wide flex items-center gap-2">
            <Mail className="w-4 h-4 text-[#142B4E]" />
            <span>Resend Transactional Emails & Localized Templates (EN / NO / IT / VN)</span>
          </h1>
          <p className="text-neutral-500 mt-0.5">
            Automatically dispatches regional order confirmations at checkout, DHL tracking notices upon dispatch, and new-order alerts only to the emails on the list below.
          </p>
        </div>
        <span
          className={`px-3 py-1.5 border font-semibold uppercase text-[11px] ${
            resendStatus?.canSend
              ? 'bg-[#4F8A47]/15 border-[#4F8A47]/40 text-[#2E5D28]'
              : resendInfo.configured
              ? 'bg-red-50 border-red-200 text-red-800'
              : 'bg-amber-50 border-amber-200 text-amber-800'
          }`}
        >
          {resendStatus?.canSend
            ? 'Resend Domain Verified'
            : resendInfo.configured
            ? 'Resend Key Saved · Domain Not Verified'
            : 'Sandbox Preview Mode (Add RESEND_API_KEY in API Vault)'}
        </span>
      </div>

      {resendStatus && resendStatus.configured && !resendStatus.canSend && (
        <div className="p-4 border border-red-200 bg-red-50 text-red-900 space-y-2">
          <div className="font-semibold uppercase tracking-wide text-[11px]">Email sending is blocked</div>
          <p>{resendStatus.message}</p>
          {resendStatus.missingRecords.length > 0 && (
            <div className="bg-white border border-red-100 p-3 space-y-1 font-mono-tabular text-[11px] text-[#1A1A1A]">
              {resendStatus.missingRecords.map((record) => (
                <div key={`${record.type}-${record.name}`}>
                  {record.type} {record.name} → {record.value}
                </div>
              ))}
            </div>
          )}
          <button
            type="button"
            disabled={verifyingDomain}
            onClick={handleVerifyDomain}
            className="px-3 py-1.5 border border-red-300 bg-white hover:bg-red-50 uppercase tracking-wider text-[11px] cursor-pointer disabled:opacity-40"
          >
            {verifyingDomain ? 'Checking DNS...' : 'Verify domain after DNS update'}
          </button>
        </div>
      )}

      <section className="border border-neutral-200 bg-white p-5 space-y-4">
        <div>
          <h2 className="text-sm font-semibold uppercase tracking-wide text-[#142B4E]">
            Order alert emails
          </h2>
          <p className="text-neutral-500 mt-1">
            Only the addresses on this list receive new-order alerts. Staff accounts are not added automatically.
            Add the admin, order manager, or anyone else who should get those emails.
          </p>
        </div>

        <form onSubmit={handleAddAlertEmail} className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
          <div className="md:col-span-8">
            <label htmlFor="order-alert-email" className="block text-[11px] text-neutral-500 mb-1">
              Add email address
            </label>
            <input
              id="order-alert-email"
              type="email"
              required
              value={alertEmailDraft}
              onChange={(e) => setAlertEmailDraft(e.target.value)}
              placeholder="ordermanager@example.com"
              className="w-full px-3 py-2 border border-neutral-300"
            />
          </div>
          <div className="md:col-span-4">
            <button
              type="submit"
              disabled={alertEmailBusy}
              className="w-full py-2 px-3 bg-[#142B4E] hover:bg-[#0f213d] text-white uppercase tracking-wider font-medium cursor-pointer disabled:opacity-60"
            >
              {alertEmailBusy ? 'Saving...' : 'Add to alert list'}
            </button>
          </div>
        </form>

        <div className="space-y-2">
          {alertEmails.length === 0 ? (
            <p className="text-neutral-500">No alert emails yet. Add one or more addresses above.</p>
          ) : (
            alertEmails.map((email) => (
              <div
                key={email}
                className="flex items-center justify-between gap-3 border border-neutral-200 px-3 py-2"
              >
                <span className="font-medium text-[#1A1A1A]">{email}</span>
                <button
                  type="button"
                  disabled={alertEmailBusy}
                  onClick={() => saveAlertEmails(alertEmails.filter((item) => item !== email))}
                  className="text-[11px] uppercase tracking-wider text-red-700 hover:underline cursor-pointer disabled:opacity-60"
                >
                  Remove
                </button>
              </div>
            ))
          )}
        </div>

        {alertEmailFeedback && (
          <div className="p-3 bg-[#F4F8F4] border border-[#4F8A47]/40 text-[#2E5D28] font-medium">
            {alertEmailFeedback}
          </div>
        )}
      </section>

      {/* Send Localized Test Email */}
      <form
        onSubmit={handleSendTest}
        className="border border-neutral-200 bg-white p-5 grid grid-cols-1 md:grid-cols-12 gap-3 items-end"
      >
        <div className="md:col-span-4">
          <label htmlFor="resend-test-to" className="block text-[11px] text-neutral-500 mb-1">
            Recipient Email *
          </label>
          <input
            id="resend-test-to"
            type="email"
            required
            value={testTo}
            onChange={(e) => setTestTo(e.target.value)}
            placeholder="customer@example.com"
            className="w-full px-3 py-2 border border-neutral-300"
          />
        </div>
        <div className="md:col-span-3">
          <label htmlFor="resend-test-region" className="block text-[11px] text-neutral-500 mb-1">
            Template Language / Region
          </label>
          <select
            id="resend-test-region"
            value={testRegion}
            onChange={(e) => setTestRegion(e.target.value as RegionCode)}
            className="w-full px-3 py-2 border border-neutral-300 bg-white"
          >
            <option value="en">EN · English (USD)</option>
            <option value="no">NO · Norsk (NOK)</option>
            <option value="it">IT · Italiano (EUR)</option>
            <option value="vn">VN · Tiếng Việt (VND)</option>
          </select>
        </div>
        <div className="md:col-span-3">
          <label htmlFor="resend-test-type" className="block text-[11px] text-neutral-500 mb-1">
            Email Template
          </label>
          <select
            id="resend-test-type"
            value={testType}
            onChange={(e) =>
              setTestType(
                e.target.value as 'order_confirmation' | 'shipping_tracking' | 'review_request'
              )
            }
            className="w-full px-3 py-2 border border-neutral-300 bg-white"
          >
            <option value="order_confirmation">Order Confirmation</option>
            <option value="shipping_tracking">DHL Shipping Tracking</option>
            <option value="review_request">Verified Purchaser Review Request</option>
          </select>
        </div>
        <div className="md:col-span-2">
          <button
            type="submit"
            disabled={sending}
            className="w-full py-2 px-3 bg-[#142B4E] hover:bg-[#0f213d] text-white uppercase tracking-wider font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" />
            <span>{sending ? 'Sending...' : 'Send Test'}</span>
          </button>
        </div>
      </form>

      {feedback && (
        <div
          className={`p-3 border font-medium ${
            /error|failed|not verified|blocked|missing dns/i.test(feedback)
              ? 'bg-red-50 border-red-200 text-red-800'
              : 'bg-[#F4F8F4] border-[#4F8A47]/40 text-[#2E5D28]'
          }`}
        >
          {feedback}
        </div>
      )}

      {/* Email Logs Table */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Emails per page"
            value={emailPageSize}
            onChange={(e) => {
              setEmailPageSize(Number(e.target.value) as 10 | 20 | 50);
              setEmailPage(1);
            }}
            className="px-2.5 py-1.5 border border-neutral-300 bg-white outline-none"
          >
            <option value={10}>10 / page</option>
            <option value={20}>20 / page</option>
            <option value={50}>50 / page</option>
          </select>
          <span className="text-[11px] font-mono-tabular text-neutral-500">
            Showing {emails.length} of {emailTotal} sent email(s)
          </span>
        </div>
        <button
          type="button"
          disabled={selectedEmailIds.length === 0 || emailDeleteBusy}
          onClick={() => deleteEmailLogs(selectedEmailIds)}
          className="px-3 py-1.5 border border-red-200 text-red-700 hover:bg-red-50 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed inline-flex items-center gap-1.5"
        >
          <Trash2 className="w-3.5 h-3.5" />
          <span>Delete selected ({selectedEmailIds.length})</span>
        </button>
      </div>
      <div className="border border-neutral-200 bg-white overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-[#F7F7F7] border-b border-neutral-200 text-neutral-600 uppercase text-[11px]">
            <tr>
              <th className="p-3 w-10">
                <input
                  type="checkbox"
                  aria-label="Select all emails on this page"
                  checked={emails.length > 0 && emails.every((em) => selectedEmailIds.includes(em.id))}
                  onChange={(e) =>
                    setSelectedEmailIds(e.target.checked ? emails.map((em) => em.id) : [])
                  }
                />
              </th>
              <th className="p-3">Order #</th>
              <th className="p-3">Template</th>
              <th className="p-3">Lang</th>
              <th className="p-3">Recipient & Subject</th>
              <th className="p-3">Delivery</th>
              <th className="p-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-100">
            {emails.map((em) => (
              <tr key={em.id} className="hover:bg-neutral-50">
                <td className="p-3">
                  <input
                    type="checkbox"
                    aria-label={`Select email log ${em.id}`}
                    checked={selectedEmailIds.includes(em.id)}
                    onChange={(e) =>
                      setSelectedEmailIds((prev) =>
                        e.target.checked ? [...prev, em.id] : prev.filter((id) => id !== em.id)
                      )
                    }
                  />
                </td>
                <td className="p-3 font-mono-tabular font-semibold">{em.order_number}</td>
                <td className="p-3 uppercase text-[11px]">{em.template_type.replace('_', ' ')}</td>
                <td className="p-3 uppercase font-mono-tabular">{em.region_code}</td>
                <td className="p-3">
                  <div className="font-medium text-[#1A1A1A]">{em.subject}</div>
                  <div className="text-[11px] text-neutral-500">{em.recipient_email}</div>
                </td>
                <td className="p-3">
                  <span
                    className={`px-2 py-0.5 text-[10px] uppercase font-semibold ${
                      em.status === 'sent'
                        ? 'bg-[#4F8A47]/15 text-[#2E5D28]'
                        : em.status === 'error'
                        ? 'bg-red-100 text-red-700'
                        : 'bg-amber-100 text-amber-800'
                    }`}
                  >
                    {em.status.replace('_', ' ')}
                  </span>
                  {em.error_message && (
                    <div className="mt-1 text-[11px] text-red-700 max-w-xs">{em.error_message}</div>
                  )}
                </td>
                <td className="p-3 text-right">
                  <div className="inline-flex items-center justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => setPreviewEmail(em)}
                      className="px-2.5 py-1 border border-[#142B4E] text-[#142B4E] hover:bg-[#142B4E] hover:text-white inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>View HTML</span>
                    </button>
                    <button
                      type="button"
                      disabled={emailDeleteBusy}
                      onClick={() => deleteEmailLogs([em.id])}
                      className="px-2.5 py-1 border border-red-200 text-red-700 hover:bg-red-50 inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete</span>
                    </button>
                  </div>
                </td>
              </tr>
            ))}
            {emails.length === 0 && (
              <tr>
                <td colSpan={7} className="p-8 text-center text-neutral-400">
                  No transactional emails logged yet. Send a test email above or place an order.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {emailTotalPages > 1 && (
        <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="font-mono-tabular text-neutral-500">
            Page {emailPage} of {emailTotalPages} ({emailTotal} total emails)
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={emailPage <= 1}
              onClick={() => setEmailPage((page) => Math.max(1, page - 1))}
              className="px-3 py-1.5 border border-neutral-300 bg-white hover:bg-neutral-50 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={emailPage >= emailTotalPages}
              onClick={() => setEmailPage((page) => Math.min(emailTotalPages, page + 1))}
              className="px-3 py-1.5 border border-neutral-300 bg-white hover:bg-neutral-50 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
            >
              Next
            </button>
          </div>
        </div>
      )}

      {/* Sandboxed HTML Email Preview Modal */}
      {previewEmail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-black/55" onClick={() => setPreviewEmail(null)} />
          <div className="relative w-full max-w-3xl bg-white border border-black/20 shadow-2xl p-5 space-y-3">
            <div className="flex items-center justify-between border-b border-neutral-200 pb-2.5">
              <div>
                <div className="font-semibold text-sm">{previewEmail.subject}</div>
                <div className="text-[11px] text-neutral-500">
                  To: {previewEmail.recipient_email} · Region: {previewEmail.region_code.toUpperCase()} · Status: {previewEmail.status}
                </div>
                {previewEmail.error_message && (
                  <div className="text-[11px] text-red-700 mt-1">{previewEmail.error_message}</div>
                )}
              </div>
              <button
                type="button"
                onClick={() => setPreviewEmail(null)}
                aria-label="Close email preview"
                className="p-1 text-neutral-500 hover:text-black cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <iframe
              title="Localized Email Template Preview"
              sandbox=""
              srcDoc={previewEmail.html_preview}
              className="w-full h-[480px] border border-neutral-200 bg-[#F5F7FA]"
            />
          </div>
        </div>
      )}
    </div>
  );
};

const GROUP_TITLES: Record<ApiCredentialItem['group'], string> = {
  auth: 'Google / Gmail Client Login OAuth',
  payments: 'Payment Gateways (Vipps, PayPal, Stripe)',
  email: 'Resend Transactional Email API',
  commerce: 'Wix E-Commerce OAuth & Mailchimp Newsletter',
  logistics: 'DHL Express Shipping API',
  analytics: 'Live Visitor GeoIP Lookup',
  ai: 'AI Concierge (Gemini / OpenAI)',
};

export const ApiVaultAndOnboardingPanel: React.FC<{
  authToken: string;
  googleCallbackUrl?: string;
  onRefreshSettings: () => void;
}> = ({ authToken, googleCallbackUrl: serverCallbackUrl, onRefreshSettings }) => {
  const [credentials, setCredentials] = useState<ApiCredentialItem[]>([]);
  const [draftValues, setDraftValues] = useState<Partial<Record<ApiCredentialKey, string>>>({});
  const [saving, setSaving] = useState(false);
  const [verifying, setVerifying] = useState<string | null>(null);
  const [verifyResults, setVerifyResults] = useState<Record<string, GatewayVerificationResult>>({});
  const [wixPopupUrl, setWixPopupUrl] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [copiedUri, setCopiedUri] = useState(false);

  const loadCredentials = useCallback(async () => {
    const res = await fetch('/api/admin/credentials', {
      headers: { Authorization: `Bearer ${authToken}` },
    });
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data.credentials)) setCredentials(data.credentials);
    }
  }, [authToken]);

  useEffect(() => {
    loadCredentials();
  }, [loadCredentials]);

  const handleSaveVault = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload: Partial<Record<ApiCredentialKey, string | null>> = {};
    for (const [k, v] of Object.entries(draftValues)) {
      if (v && v.trim()) {
        payload[k as ApiCredentialKey] = v.trim();
      }
    }
    if (Object.keys(payload).length === 0) {
      setFeedback('Enter at least one new API key to save.');
      return;
    }
    setSaving(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/admin/credentials', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ credentials: payload }),
      });
      const data = await res.json();
      if (res.ok) {
        if (Array.isArray(data.credentials)) setCredentials(data.credentials);
        setDraftValues({});
        setFeedback('API Vault updated cleanly in SQLite.');
        onRefreshSettings();
      } else {
        setFeedback(data.error || 'Could not update credentials.');
      }
    } finally {
      setSaving(false);
    }
  };

  const sandboxToggleKeys = ['VIPPS_SANDBOX', 'PAYPAL_SANDBOX', 'STRIPE_SANDBOX'] as const;
  const isSandboxToggleKey = (key: string): key is (typeof sandboxToggleKeys)[number] =>
    (sandboxToggleKeys as readonly string[]).includes(key);

  const isSandboxEnabled = (item: ApiCredentialItem): boolean => {
    const raw = (draftValues[item.key] ?? item.maskedValue ?? '').toLowerCase().trim();
    if (raw === '1' || raw === 'true' || raw === 'on' || raw === 'yes' || raw === 'sandbox') return true;
    if (raw === '0' || raw === 'false' || raw === 'off' || raw === 'no' || raw === 'live') return false;
    // Unset defaults: Stripe test key → sandbox; others → live
    if (item.key === 'STRIPE_SANDBOX') {
      const stripe = credentials.find((c) => c.key === 'STRIPE_SECRET_KEY');
      const sk = (stripe?.maskedValue || '').toLowerCase();
      return sk.includes('sk_test') || !stripe?.configured;
    }
    return false;
  };

  const handleToggleSandbox = async (key: (typeof sandboxToggleKeys)[number], enabled: boolean) => {
    setSaving(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/admin/credentials', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ credentials: { [key]: enabled ? 'true' : 'false' } }),
      });
      const data = await res.json();
      if (res.ok) {
        if (Array.isArray(data.credentials)) setCredentials(data.credentials);
        setDraftValues((prev) => {
          const next = { ...prev };
          delete next[key];
          return next;
        });
        setFeedback(
          `${key.replace('_SANDBOX', '')} ${enabled ? 'sandbox' : 'live'} mode saved.`
        );
        onRefreshSettings();
      } else {
        setFeedback(data.error || 'Could not update sandbox mode.');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleClearKey = async (key: ApiCredentialKey) => {
    setSaving(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/admin/credentials', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ credentials: { [key]: null } }),
      });
      const data = await res.json();
      if (res.ok) {
        if (Array.isArray(data.credentials)) setCredentials(data.credentials);
        setDraftValues((prev) => {
          const next = { ...prev };
          delete next[key];
          return next;
        });
        setFeedback(`Removed stored key for ${key}.`);
        onRefreshSettings();
      }
    } finally {
      setSaving(false);
    }
  };

  const handleVerifyProvider = async (provider: string) => {
    setVerifying(provider);
    try {
      const res = await fetch(`/api/admin/integrations/${provider}/verify`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const data = await res.json();
      if (res.ok && data.result) {
        setVerifyResults((prev) => ({ ...prev, [provider]: data.result }));
      }
    } finally {
      setVerifying(null);
    }
  };

  const handleGenerateWixAuthUrl = async () => {
    const res = await fetch('/api/admin/integrations/wix/auth-url', {
      headers: { Authorization: `Bearer ${authToken}` },
    });
    const data = await res.json();
    if (data.authUrl) {
      setWixPopupUrl(data.authUrl);
    } else {
      setFeedback(data.error || 'Add WIX_CLIENT_ID in the API Vault below first.');
    }
  };

  const groups: ApiCredentialItem['group'][] = [
    'auth',
    'payments',
    'email',
    'commerce',
    'logistics',
    'analytics',
    'ai',
  ];

  const googleCallbackUrl =
    serverCallbackUrl ||
    (typeof window !== 'undefined'
      ? `${window.location.origin}/api/auth/google/callback`
      : '/api/auth/google/callback');

  const onboardingProviders = [
    {
      id: 'google',
      title: 'Google / Gmail Client OAuth',
      desc: `Enables "Continue with Gmail" customer login + automatic Mailchimp audience sync. Authorized Redirect URI: ${googleCallbackUrl}`,
    },
    {
      id: 'vipps',
      title: 'Vipps MobilePay (Norway)',
      desc: 'Verifies Vipps Access Token (api.vipps.no or apitest when VIPPS_SANDBOX is on) + Checkout Shipping Prefill.',
    },
    {
      id: 'paypal',
      title: 'PayPal Commerce Onboarding',
      desc: 'Validates PayPal REST OAuth2 via live or sandbox API depending on PAYPAL_SANDBOX toggle below.',
    },
    {
      id: 'stripe',
      title: 'Stripe Connect & Cards',
      desc: 'Verifies Stripe /v1/account. Use STRIPE_SANDBOX + sk_test_ keys for test charges.',
    },
    {
      id: 'wix',
      title: 'Wix Store OAuth Onboarding',
      desc: 'Connects Wix Client ID & Secret or launches interactive Wix App OAuth Consent URL.',
    },
    {
      id: 'resend',
      title: 'Resend Multi-Language Email',
      desc: 'Verifies RESEND_API_KEY & verified sending domain for EN/NO/IT/VN order receipts.',
    },
  ];

  return (
    <div className="space-y-6 text-xs">
      <div className="border-b border-neutral-200 pb-3">
        <h1 className="text-base font-semibold uppercase tracking-wide flex items-center gap-2">
          <KeyRound className="w-4 h-4 text-[#142B4E]" />
          <span>Owner API Vault & Gateway Onboarding (Gmail · PayPal · Stripe · Vipps · Wix · Resend)</span>
        </h1>
        <p className="text-neutral-500 mt-0.5">
          Add, update, or remove environment keys directly from Admin. Values are stored server-side and masked immediately after saving.
        </p>
      </div>

      {feedback && (
        <div className="p-3 bg-[#F4F8F4] border border-[#4F8A47]/40 text-[#2E5D28] font-medium">
          {feedback}
        </div>
      )}

      {/* Custom Domain Google OAuth Redirect URI Guidance */}
      <div className="border border-[#142B4E]/25 bg-[#F8FAFC] p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1 min-w-0 flex-1">
          <div className="font-semibold text-[#142B4E] uppercase tracking-wider text-[11px]">
            Active Google OAuth Authorized Redirect URI (Server-Resolved)
          </div>
          <div className="font-mono-tabular text-[11px] bg-white border border-neutral-200 px-2.5 py-1.5 break-all">
            {googleCallbackUrl}
          </div>
          <p className="text-[11px] text-neutral-600">
            On a custom DigitalOcean / Nginx server, set <strong className="font-mono-tabular">PUBLIC_DOMAIN_URL</strong> below (e.g. <span className="font-mono-tabular">https://montenapoleone1974.com</span>) so OAuth always uses your live domain instead of a preview host.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            if (typeof navigator !== 'undefined' && navigator.clipboard) {
              navigator.clipboard.writeText(googleCallbackUrl).catch(() => {});
            }
            setCopiedUri(true);
            setTimeout(() => setCopiedUri(false), 2000);
          }}
          className="px-3.5 py-2 border border-[#142B4E] text-[#142B4E] hover:bg-[#142B4E] hover:text-white text-[11px] uppercase tracking-wider shrink-0 cursor-pointer transition-colors"
        >
          {copiedUri ? 'Copied URI' : 'Copy Callback URI'}
        </button>
      </div>

      {/* Onboarding & Live Gateway Connection Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {onboardingProviders.map((prov) => {
          const result = verifyResults[prov.id];
          return (
            <div key={prov.id} className="border border-neutral-200 bg-white p-4 flex flex-col justify-between gap-3">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[#142B4E]">{prov.title}</span>
                  {result && (
                    <span
                      className={`px-2 py-0.5 text-[10px] uppercase font-semibold ${
                        result.ok
                          ? 'bg-[#4F8A47]/15 text-[#2E5D28]'
                          : result.mode === 'error'
                          ? 'bg-red-100 text-red-700'
                          : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {result.mode.replace('_', ' ')}
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-neutral-500 leading-relaxed">{prov.desc}</p>
                {result && (
                  <div className="p-2 bg-[#FAFAFA] border border-neutral-200 text-[11px] text-neutral-700">
                    {result.message}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={verifying === prov.id}
                  onClick={() => handleVerifyProvider(prov.id)}
                  className="px-3 py-1.5 bg-[#142B4E] hover:bg-[#0f213d] text-white text-[11px] uppercase tracking-wider inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {verifying === prov.id ? (
                    <RefreshCw className="w-3 h-3 animate-spin" />
                  ) : (
                    <ShieldCheck className="w-3 h-3" />
                  )}
                  <span>{verifying === prov.id ? 'Checking...' : 'Verify / Onboard'}</span>
                </button>

                {prov.id === 'wix' && (
                  <button
                    type="button"
                    onClick={handleGenerateWixAuthUrl}
                    className="px-3 py-1.5 border border-[#142B4E] text-[#142B4E] hover:bg-[#142B4E]/5 text-[11px] uppercase tracking-wider cursor-pointer"
                  >
                    Connect Wix OAuth
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {wixPopupUrl && (
        <div className="p-4 border border-[#142B4E]/30 bg-[#F7F9FC] flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="font-semibold text-[#142B4E]">Wix OAuth Consent URL Ready</div>
            <div className="text-[11px] text-neutral-600 font-mono-tabular break-all mt-0.5">
              {wixPopupUrl}
            </div>
          </div>
          <a
            href={wixPopupUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="px-3.5 py-2 bg-[#142B4E] text-white text-[11px] uppercase tracking-wider inline-flex items-center gap-1.5"
          >
            <span>Open Wix Installer</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>
      )}

      {/* Owner Env & API Key Editor */}
      <form onSubmit={handleSaveVault} className="space-y-5">
        {groups.map((grp) => {
          const items = credentials.filter((c) => c.group === grp);
          if (items.length === 0) return null;
          return (
            <div key={grp} className="border border-neutral-200 bg-white p-5 space-y-3">
              <div className="font-semibold uppercase tracking-wider text-[#142B4E] border-b border-neutral-100 pb-2">
                {GROUP_TITLES[grp]}
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {items.map((item) => {
                  if (isSandboxToggleKey(item.key)) {
                    const on = isSandboxEnabled(item);
                    return (
                      <div
                        key={item.key}
                        className="p-3 border border-amber-200/80 bg-amber-50/40 space-y-2 md:col-span-2"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div>
                            <div className="font-semibold text-[#1A1A1A]">{item.label}</div>
                            <div className="text-[10px] font-mono-tabular text-neutral-500">{item.key}</div>
                            <p className="text-[11px] text-neutral-600 mt-1">
                              When ON, checkout uses test/sandbox endpoints (
                              {item.key === 'VIPPS_SANDBOX'
                                ? 'apitest.vipps.no'
                                : item.key === 'PAYPAL_SANDBOX'
                                  ? 'api-m.sandbox.paypal.com'
                                  : 'Stripe test / sk_test_'}
                              ). Turn OFF for live production charges.
                            </p>
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={on}
                            disabled={saving}
                            onClick={() => handleToggleSandbox(item.key, !on)}
                            className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors cursor-pointer ${
                              on
                                ? 'bg-amber-500 border-amber-600'
                                : 'bg-neutral-300 border-neutral-400'
                            }`}
                          >
                            <span
                              className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${
                                on ? 'translate-x-6' : 'translate-x-1'
                              }`}
                            />
                          </button>
                        </div>
                        <div className="flex items-center gap-2">
                          <span
                            className={`px-2 py-0.5 text-[10px] uppercase font-semibold ${
                              on
                                ? 'bg-amber-100 text-amber-900'
                                : 'bg-[#4F8A47]/15 text-[#2E5D28]'
                            }`}
                          >
                            {on ? 'Sandbox / Test' : 'Live Production'}
                          </span>
                          {item.source === 'vault' && (
                            <button
                              type="button"
                              onClick={() => handleClearKey(item.key)}
                              className="text-[10px] uppercase tracking-wider text-neutral-500 hover:text-red-600 cursor-pointer"
                            >
                              Reset to default
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  }

                  return (
                  <div key={item.key} className="p-3 border border-neutral-200 bg-[#FAFAFA] space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="font-semibold text-[#1A1A1A]">{item.label}</div>
                        <div className="text-[10px] font-mono-tabular text-neutral-500">{item.key}</div>
                      </div>
                      <span
                        className={`px-2 py-0.5 text-[10px] uppercase font-semibold ${
                          item.configured
                            ? 'bg-[#4F8A47]/15 text-[#2E5D28]'
                            : 'bg-neutral-200 text-neutral-600'
                        }`}
                      >
                        {item.source === 'vault'
                          ? 'Stored in Vault'
                          : item.source === 'env'
                          ? 'From .env'
                          : 'Not Set'}
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      <input
                        type={item.secret ? 'password' : 'text'}
                        aria-label={`Value for ${item.key}`}
                        value={draftValues[item.key] ?? ''}
                        onChange={(e) =>
                          setDraftValues((prev) => ({ ...prev, [item.key]: e.target.value }))
                        }
                        placeholder={
                          item.configured
                            ? `Saved (${item.maskedValue}) — enter new value to replace`
                            : 'Enter key or credential...'
                        }
                        className="flex-1 px-2.5 py-1.5 border border-neutral-300 bg-white font-mono-tabular text-[11px] outline-none focus:border-[#142B4E]"
                      />
                      {item.source === 'vault' && (
                        <button
                          type="button"
                          onClick={() => handleClearKey(item.key)}
                          aria-label={`Remove ${item.key}`}
                          title="Remove stored key from Vault"
                          className="p-1.5 border border-red-200 text-red-600 hover:bg-red-50 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                  );
                })}
              </div>
            </div>
          );
        })}

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="px-6 py-2.5 bg-[#142B4E] hover:bg-[#0f213d] text-white uppercase tracking-wider font-medium inline-flex items-center gap-2 cursor-pointer"
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>{saving ? 'Saving Vault...' : 'Save API Credentials to Vault'}</span>
          </button>
        </div>
      </form>
    </div>
  );
};
