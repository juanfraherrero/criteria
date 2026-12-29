import { z } from 'zod';

export const deviceStartSchema = z.strictObject({
  clientName: z.string().trim().min(1).max(100),
});
export type DeviceStart = z.infer<typeof deviceStartSchema>;

export const devicePollSchema = z.strictObject({
  deviceCode: z.string().min(20).max(200),
});
export type DevicePollRequest = z.infer<typeof devicePollSchema>;
