import apiClient from './client';
import { readInspectionFeePolicy, type InspectionFeePolicy } from '../utils/inspection-fee';

export const inspectionFeeApi = {
  /** GET /inspection-fee/policy: the policy a booking screen shows before the customer agrees. */
  async policy(): Promise<InspectionFeePolicy> {
    const res = await apiClient.get<{ data: unknown }>('/inspection-fee/policy');
    const policy = readInspectionFeePolicy(res.data?.data);
    if (!policy) throw new Error('Chưa tải được chính sách phí kiểm tra.');
    return policy;
  },
};
