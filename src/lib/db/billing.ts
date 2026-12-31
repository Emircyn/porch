import type { BillingUpdate } from "@/lib/billing"

import type { Database } from "./client"

/** The only writes to the plan and Stripe columns. For the Stripe webhook and checkout, never for user input. */

export async function setStripeCustomer(db: Database, userId: string, customerId: string) {
  await db
    .prepare("update profiles set stripe_customer_id = ?, updated_at = ? where id = ?")
    .bind(customerId, new Date().toISOString(), userId)
    .run()
}

/** Matches on the Stripe customer first, then on the user id we put in the checkout metadata. Null when nobody matches. */
export async function saveBilling(db: Database, update: BillingUpdate, userId: string | null) {
  const save = (column: "stripe_customer_id" | "id", value: string) =>
    db
      .prepare(
        `update profiles set plan = ?, stripe_customer_id = ?, stripe_subscription_id = ?, subscription_status = ?,
           current_period_end = ?, cancel_at_period_end = ?, updated_at = ?
         where ${column} = ? returning username`
      )
      .bind(
        update.plan,
        update.stripe_customer_id,
        update.stripe_subscription_id,
        update.subscription_status,
        update.current_period_end,
        update.cancel_at_period_end ? 1 : 0,
        new Date().toISOString(),
        value
      )
      .first<{ username: string | null }>()
  return (await save("stripe_customer_id", update.stripe_customer_id)) ?? (userId ? await save("id", userId) : null)
}
