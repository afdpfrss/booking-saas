// 入力検証(zod)。API の入口でここを通ったものだけを処理する
import { z } from 'zod';
import { DATE_RE, isValidDate } from './time';

export const dateSchema = z.string().regex(DATE_RE, '日付は YYYY-MM-DD で指定してください').refine(isValidDate, '日付が正しくありません');
const minutes = z.number().int().min(0).max(24 * 60).refine((n) => n % 15 === 0, '15 分刻みで指定してください');

export const createBookingSchema = z.object({
  serviceId: z.string().min(1).max(64),
  date: dateSchema,
  startMin: minutes,
  name: z.string().trim().min(1, 'お名前を入力してください').max(40, 'お名前は 40 文字までです'),
  phone: z
    .string()
    .trim()
    .max(20)
    .regex(/^[0-9()+\- ]*$/, '電話番号は数字とハイフンで入力してください')
    .optional()
    .default(''),
});

export const codeSchema = z.string().trim().toUpperCase().regex(/^[A-Z2-9]{8}$/, '確認コードは英数字 8 文字です');

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(120),
  password: z.string().min(1).max(200),
});

export const serviceInputSchema = z.object({
  name: z.string().trim().min(1).max(40),
  durationMin: z.number().int().min(15).max(240).refine((n) => n % 15 === 0, '15 分刻みで指定してください'),
  priceYen: z.number().int().min(0).max(1_000_000),
  active: z.boolean().default(true),
});
export const servicePatchSchema = serviceInputSchema.partial();

export const hoursSchema = z
  .array(
    z.object({
      weekday: z.number().int().min(0).max(6),
      openMin: minutes.nullable(),
      closeMin: minutes.nullable(),
    }),
  )
  .length(7)
  .refine((rows) => new Set(rows.map((r) => r.weekday)).size === 7, '曜日が重複しています')
  .refine(
    (rows) =>
      rows.every((r) =>
        r.openMin == null && r.closeMin == null ? true : r.openMin != null && r.closeMin != null && r.openMin < r.closeMin,
      ),
    '開店時刻は閉店時刻より前にしてください',
  );

export const holidaySchema = z.object({ date: dateSchema, note: z.string().trim().max(40).optional().default('') });

export type CreateBookingInput = z.infer<typeof createBookingSchema>;
