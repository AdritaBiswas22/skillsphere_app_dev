import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/errors/api_exception.dart';
import '../../../core/router/app_router.dart';
import '../../auth/application/auth_controller.dart';
import '../../chat/application/chat_connection.dart';
import '../../chat/data/chat_models.dart';
import '../data/app_notification.dart';
import '../data/notifications_repository.dart';
import '../data/push_client.dart';

/// The screen a notification is about, or null if there is none.
///
/// For an [admin], SESSION_DISPUTE means "New dispute" about other students'
/// session (Phase 12 decision H). The session screen is only for its two
/// students, so such a notification opens nothing; disputes are handled in
/// the admin dashboard.
String? notificationRoute(
  NotificationType type,
  String entityId, {
  bool admin = false,
}) {
  if (admin && type == NotificationType.sessionDispute) return null;
  // Notification in the list: which screen opens
  return switch (type.entity) {
    // About a request: open the request
    NotificationEntity.learningRequest => Routes.learningRequest(entityId),
    // About a session: open the session
    NotificationEntity.session => Routes.session(entityId),
    // About a message: open the chat
    NotificationEntity.conversation => Routes.chat(entityId),
    null => null,
  };
}

/// Push notifications while a student is signed in: registers this phone,
/// and opens the right screen when a notification is tapped. The server stops
/// sending to this phone when the student signs out.
final pushNotificationsProvider = Provider<void>((ref) {
  if (ref.watch(currentUserIdProvider) != null) unawaited(_start(ref));
});

Future<void> _start(Ref ref) async {
  final push = ref.read(pushClientProvider);
  if (!await push.start() || !ref.mounted) return;

  final repository = ref.read(notificationsRepositoryProvider);
  final connection = ref.read(chatConnectionProvider.notifier);
  final router = ref.read(routerProvider);

  Future<void> saveAddress(String token) async {
    try {
      await repository.registerDevice(
        token: token,
        platform: defaultTargetPlatform == TargetPlatform.iOS
            ? 'IOS'
            : 'ANDROID',
      );
    } on ApiException {
      // Tried again the next time the app starts.
    }
  }

  Future<void> open(Map<String, dynamic> data) async {
    final id = data['notificationId'];
    final entityId = data['entityId'];
    if (id is! String || entityId is! String) return;
    final type = NotificationType.parse(data['type'] as String?);
    final admin = ref.read(currentUserIsAdminProvider);
    unawaited(
      router.push(
        notificationRoute(type, entityId, admin: admin) ?? Routes.home,
      ),
    );
    try {
      await repository.markRead(id);
      connection.publishLocal(const NotificationsChangedEvent());
    } on ApiException {
      // It stays unread in the notification centre.
    }
  }

  final subscriptions = [
    push.addresses.listen(saveAddress),
    push.tapped.listen(open),
    push.received.listen(
      (_) => connection.publishLocal(const NotificationsChangedEvent()),
    ),
  ];
  ref.onDispose(() {
    for (final subscription in subscriptions) {
      unawaited(subscription.cancel());
    }
  });

  final launch = await push.launchedFrom();
  if (launch != null && ref.mounted) unawaited(open(launch));

  try {
    await push.askPermission();
    await push.register();
  } on Exception {
    // E.g. no Google Play services or no internet: tried again at the next start.
  }
}
