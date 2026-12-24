import apiClient from './client';

export interface InvitationContact {
  customerName: string | null;
  /** Null: the customer has no number on file; the chat is still available. */
  phone: string | null;
}

const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : null);

/**
 * Contact before accepting. Every read is logged and rate limited by the server, so call these only when
 * the technician presses the button, and never keep the phone in a cache or in storage.
 */
export const invitationContactApi = {
  async contact(invitationId: string): Promise<InvitationContact> {
    const res = await apiClient.post<{ data?: { customerName?: unknown; phone?: unknown } }>(`/invitations/${encodeURIComponent(invitationId)}/contact`);
    if (!res.data?.data) throw new Error('Chưa lấy được số điện thoại của khách.');
    return { customerName: text(res.data.data.customerName), phone: text(res.data.data.phone) };
  },

  async conversation(invitationId: string): Promise<string> {
    const res = await apiClient.post<{ data?: { conversationId?: unknown } }>(`/invitations/${encodeURIComponent(invitationId)}/conversation`);
    const id = text(res.data?.data?.conversationId);
    if (!id) throw new Error('Chưa mở được cuộc trò chuyện.');
    return id;
  },
};
