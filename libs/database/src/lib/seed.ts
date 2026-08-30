import 'reflect-metadata';
import { config } from 'dotenv';
import * as bcrypt from 'bcrypt';
import { AppDataSource } from './data-source';
import {
  ActivityLogEntity,
  AdminUserEntity,
  CallLogEntity,
  DeviceTokenEntity,
  FeatureFlagEntity,
  GoalEntity,
  HabitEntity,
  NotificationLogEntity,
  SubscriptionEntity,
  UserEntity,
} from './entities';
import {
  ActivityStatus,
  BillingCycle,
  CallStatus,
  DevicePlatform,
  GoalCategory,
  GoalStatus,
  HabitFrequency,
  NotificationChannel,
  NotificationStatus,
  NotificationType,
  PaymentProvider,
  SubscriptionPlan,
  SubscriptionStatus,
  UserPlan,
  UserRole,
} from '@org/shared';

config();

/**
 * Realistic local-dev fixture data — NOT for production. Idempotent: clears the
 * transactional tables (leaving `notification_templates`, seeded by the initial
 * migration, untouched) before inserting, so it's safe to re-run.
 *
 * Usage: `npm run seed`
 */
async function seed() {
  await AppDataSource.initialize();

  await AppDataSource.query(
    'TRUNCATE TABLE analytics_events, audit_logs, notification_logs, call_logs, activity_logs, device_tokens, habits, goals, subscriptions, notification_preferences, users, admin_users, feature_flags RESTART IDENTITY CASCADE',
  );

  const userRepo = AppDataSource.getRepository(UserEntity);
  const goalRepo = AppDataSource.getRepository(GoalEntity);
  const habitRepo = AppDataSource.getRepository(HabitEntity);
  const activityRepo = AppDataSource.getRepository(ActivityLogEntity);
  const callLogRepo = AppDataSource.getRepository(CallLogEntity);
  const notificationLogRepo = AppDataSource.getRepository(
    NotificationLogEntity,
  );
  const subscriptionRepo = AppDataSource.getRepository(SubscriptionEntity);
  const adminRepo = AppDataSource.getRepository(AdminUserEntity);
  const deviceTokenRepo = AppDataSource.getRepository(DeviceTokenEntity);
  const featureFlagRepo = AppDataSource.getRepository(FeatureFlagEntity);

  const daysAgo = (n: number) => {
    const d = new Date();
    d.setDate(d.getDate() - n);
    return d.toISOString().slice(0, 10);
  };

  // --- Admin users (back-office login for the Angular admin app) ---
  const devAdminPassword =
    process.env.SEED_ADMIN_PASSWORD ?? 'dev-admin-password';
  await adminRepo.save(
    adminRepo.create({
      email: 'admin@motivation.local',
      passwordHash: await bcrypt.hash(devAdminPassword, 12),
      name: 'Dev Admin',
      role: UserRole.SUPER_ADMIN,
    }),
  );

  // --- Users ---
  const aisha = await userRepo.save(
    userRepo.create({
      phone: '+919810000001',
      email: 'aisha@example.com',
      name: 'Aisha Sharma',
      plan: UserPlan.PREMIUM,
      role: UserRole.USER,
      callOptIn: true,
      callOptInAt: new Date(),
      maxCallsPerDay: 3,
      whatsappNumber: '+919810000001',
      timezone: 'Asia/Kolkata',
    }),
  );

  const rahul = await userRepo.save(
    userRepo.create({
      phone: '+919810000002',
      email: 'rahul@example.com',
      name: 'Rahul Verma',
      plan: UserPlan.FREE,
      role: UserRole.USER,
      callOptIn: false,
      timezone: 'Asia/Kolkata',
    }),
  );

  // --- Subscription (Aisha, premium) ---
  await subscriptionRepo.save(
    subscriptionRepo.create({
      userId: aisha.id,
      plan: SubscriptionPlan.PREMIUM,
      status: SubscriptionStatus.ACTIVE,
      paymentProvider: PaymentProvider.RAZORPAY,
      providerSubscriptionId: 'sub_dev_mock_001',
      amountPaise: 49900,
      billingCycle: BillingCycle.MONTHLY,
      startsAt: new Date(new Date().setDate(new Date().getDate() - 20)),
      endsAt: new Date(new Date().setDate(new Date().getDate() + 10)),
    }),
  );

  // --- Device tokens (Aisha on two devices, Rahul on one) ---
  await deviceTokenRepo.save([
    deviceTokenRepo.create({
      userId: aisha.id,
      token: 'dev-fcm-token-aisha-ios',
      platform: DevicePlatform.IOS,
      deviceId: 'aisha-iphone',
      lastUsedAt: new Date(),
    }),
    deviceTokenRepo.create({
      userId: aisha.id,
      token: 'dev-fcm-token-aisha-android',
      platform: DevicePlatform.ANDROID,
      deviceId: 'aisha-tablet',
      lastUsedAt: new Date(),
    }),
    deviceTokenRepo.create({
      userId: rahul.id,
      token: 'dev-fcm-token-rahul-android',
      platform: DevicePlatform.ANDROID,
      deviceId: 'rahul-pixel',
      lastUsedAt: new Date(),
    }),
  ]);

  // --- Feature flags ---
  // Call engine defaults OFF in dev: nothing should place calls until the
  // provider is configured and consent flows have been exercised.
  await featureFlagRepo.save([
    featureFlagRepo.create({
      key: 'call_engine.enabled',
      description: 'Master switch for outbound accountability calls.',
      isEnabled: false,
    }),
    featureFlagRepo.create({
      key: 'whatsapp_fallback.enabled',
      description: 'Send a WhatsApp message when a call is not placed or not answered.',
      isEnabled: true,
    }),
    featureFlagRepo.create({
      key: 'ai_motivation.enabled',
      description: 'Route motivation messages through the AI engine instead of the rule-based one.',
      isEnabled: false,
    }),
  ]);

  // --- Goals ---
  const upsc = await goalRepo.save(
    goalRepo.create({
      userId: aisha.id,
      title: 'Crack UPSC 2027',
      description: 'Clear the Civil Services Examination in the 2027 cycle.',
      category: GoalCategory.EXAM,
      targetDate: '2027-06-01',
      status: GoalStatus.ACTIVE,
      callPriority: 2,
    }),
  );

  const fitness = await goalRepo.save(
    goalRepo.create({
      userId: rahul.id,
      title: 'Get to 75kg',
      description: 'Consistent gym routine and diet discipline.',
      category: GoalCategory.FITNESS,
      targetDate: daysAgo(-120),
      status: GoalStatus.ACTIVE,
      callPriority: 4,
    }),
  );

  // --- Habits ---
  const studyHabit = await habitRepo.save(
    habitRepo.create({
      goalId: upsc.id,
      userId: aisha.id,
      title: 'Study 4 hours',
      frequency: HabitFrequency.DAILY,
      scheduledTime: '18:00:00',
      reminderOffsetMins: 30,
      currentStreak: 3,
      longestStreak: 9,
      totalCompletions: 24,
    }),
  );

  const mockTestHabit = await habitRepo.save(
    habitRepo.create({
      goalId: upsc.id,
      userId: aisha.id,
      title: 'Complete a mock test',
      frequency: HabitFrequency.CUSTOM,
      customDays: [0, 3], // Sunday, Wednesday
      scheduledTime: '09:00:00',
      reminderOffsetMins: 60,
      currentStreak: 0,
      longestStreak: 4,
      totalCompletions: 6,
    }),
  );

  const gymHabit = await habitRepo.save(
    habitRepo.create({
      goalId: fitness.id,
      userId: rahul.id,
      title: 'Gym session',
      frequency: HabitFrequency.WEEKDAYS,
      scheduledTime: '07:00:00',
      reminderOffsetMins: 15,
      currentStreak: 1,
      longestStreak: 12,
      totalCompletions: 31,
    }),
  );

  // --- Activity logs: last 7 days, mixed done/missed/skipped ---
  const studyPattern: ActivityStatus[] = [
    ActivityStatus.DONE,
    ActivityStatus.DONE,
    ActivityStatus.MISSED,
    ActivityStatus.DONE,
    ActivityStatus.DONE,
    ActivityStatus.DONE,
    ActivityStatus.SKIPPED,
  ];
  for (let i = 0; i < studyPattern.length; i++) {
    const status = studyPattern[studyPattern.length - 1 - i];
    await activityRepo.save(
      activityRepo.create({
        habitId: studyHabit.id,
        userId: aisha.id,
        status,
        scheduledDate: daysAgo(i),
        completedAt: status === ActivityStatus.DONE ? new Date() : null,
        notes: status === ActivityStatus.SKIPPED ? 'Travel day' : null,
      }),
    );
  }

  const gymPattern: ActivityStatus[] = [
    ActivityStatus.DONE,
    ActivityStatus.MISSED,
    ActivityStatus.MISSED,
    ActivityStatus.DONE,
    ActivityStatus.DONE,
  ];
  for (let i = 0; i < gymPattern.length; i++) {
    const status = gymPattern[gymPattern.length - 1 - i];
    await activityRepo.save(
      activityRepo.create({
        habitId: gymHabit.id,
        userId: rahul.id,
        status,
        scheduledDate: daysAgo(i),
        completedAt: status === ActivityStatus.DONE ? new Date() : null,
      }),
    );
  }

  // --- Call logs (Aisha missed a study session -> accountability call) ---
  await callLogRepo.save(
    callLogRepo.create({
      userId: aisha.id,
      habitId: studyHabit.id,
      provider: 'exotel',
      callSid: 'CA_dev_mock_001',
      status: CallStatus.ANSWERED,
      durationSecs: 42,
      triggeredAt: new Date(new Date().setDate(new Date().getDate() - 5)),
      answeredAt: new Date(new Date().setDate(new Date().getDate() - 5)),
      endedAt: new Date(new Date().setDate(new Date().getDate() - 5)),
    }),
  );

  await callLogRepo.save(
    callLogRepo.create({
      userId: aisha.id,
      habitId: mockTestHabit.id,
      provider: 'exotel',
      status: CallStatus.MISSED,
      fallbackSent: true,
      triggeredAt: new Date(new Date().setDate(new Date().getDate() - 2)),
    }),
  );

  // --- Notification logs ---
  await notificationLogRepo.save(
    notificationLogRepo.create({
      userId: aisha.id,
      habitId: studyHabit.id,
      channel: NotificationChannel.PUSH,
      type: NotificationType.MISSED,
      title: '⚠ Missed Habit',
      body: 'You missed "Study 4 hours" today. Your streak was 3 days. Get back on track tomorrow!',
      status: NotificationStatus.DELIVERED,
    }),
  );

  await notificationLogRepo.save(
    notificationLogRepo.create({
      userId: aisha.id,
      habitId: mockTestHabit.id,
      channel: NotificationChannel.WHATSAPP,
      type: NotificationType.CALL_FOLLOWUP,
      body: 'Hi Aisha, we tried calling but couldn\'t reach you. Reply DONE if you completed "Complete a mock test" today.',
      status: NotificationStatus.SENT,
    }),
  );

  // eslint-disable-next-line no-console
  console.log('Seed complete:', {
    users: await userRepo.count(),
    adminUsers: await adminRepo.count(),
    deviceTokens: await deviceTokenRepo.count(),
    featureFlags: await featureFlagRepo.count(),
    goals: await goalRepo.count(),
    habits: await habitRepo.count(),
    activityLogs: await activityRepo.count(),
    callLogs: await callLogRepo.count(),
    notificationLogs: await notificationLogRepo.count(),
    subscriptions: await subscriptionRepo.count(),
  });

  await AppDataSource.destroy();
}

seed().catch(async (err) => {
  // eslint-disable-next-line no-console
  console.error('Seed failed:', err);
  await AppDataSource.destroy();
  process.exit(1);
});
