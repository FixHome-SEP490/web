import apiClient from './client';
import { readGuaranteePolicy, type GuaranteePolicy } from '../utils/guarantee';

export const bookingGuaranteeApi = {
  /** GET /booking-guarantee/policy: whether this customer is offered the optional guarantee, and the wallet amounts. */
  async policy(): Promise<GuaranteePolicy> {
    const res = await apiClient.get<{ data: unknown }>('/booking-guarantee/policy');
    const policy = readGuaranteePolicy(res.data?.data);
    if (!policy) throw new Error('Chưa tải được thông tin khoản đảm bảo.');
    return policy;
  },
};
