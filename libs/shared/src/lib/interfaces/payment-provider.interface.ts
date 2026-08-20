import { BillingCycle, SubscriptionPlan } from '../enums';

export interface CreateSubscriptionParams {
  userId: string;
  plan: SubscriptionPlan;
  billingCycle: BillingCycle;
}

export interface CreateSubscriptionResult {
  providerSubscriptionId: string;
  amountPaise: number;
  startsAt: Date;
  endsAt: Date;
}

/** Abstraction over the payment vendor (Razorpay/Stripe per `subscriptions.payment_provider`). */
export interface PaymentProviderClient {
  readonly providerName: string;
  createSubscription(params: CreateSubscriptionParams): Promise<CreateSubscriptionResult>;
  cancelSubscription(providerSubscriptionId: string): Promise<void>;
}
