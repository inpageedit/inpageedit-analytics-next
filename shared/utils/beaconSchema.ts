import z from 'zod'
import type { IPEBeaconPayload } from '#shared/types/index.js'

/**
 * A released version: `x.y.z`, optionally with `-alpha.n`, `-beta.n` or `-rc.n`. Anything else
 * (dev builds, forks) is recorded without a version.
 */
const VERSION_REGEXP = /^\d+\.\d+\.\d+(?:-(?:alpha|beta|rc)\.\d+)?$/

export const beaconSchema: z.ZodType<IPEBeaconPayload> = z.object({
  siteApi: z.string(),
  siteName: z.string().optional(),
  userName: z.string(),
  userId: z.number(),
  version: z
    .string()
    .optional()
    .transform((v) => (v ? (v.match(VERSION_REGEXP) ? v : undefined) : undefined)),
  usages: z.array(
    z.object({
      ts: z.number(),
      feature: z.string(),
      subtype: z.string().optional(),
      page: z.string().optional(),
    })
  ),
})
