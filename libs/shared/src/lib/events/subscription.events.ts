export const SUBSCRIPTION_UPDATED_ROUTING_KEY = 'subscription.updated';

export interface SubscriptionUpdatedEvent {
  userId: string;
  subscriptionId: string;
  plan: string;
  status: string;
}
