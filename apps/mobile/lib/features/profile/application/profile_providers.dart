import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/errors/api_exception.dart';
import '../../../core/network/api_guard.dart';
import '../../auth/application/auth_controller.dart';
import '../data/profile_models.dart';
import '../data/profile_repository.dart';

const _signedOut = ApiException(
  type: ApiErrorType.unauthorized,
  message: 'Please sign in.',
);

/// The signed-in student's profile. Cached while signed in; reloaded after
/// edits (`ref.invalidate`) and dropped on sign-out or account change.
final myProfileProvider = FutureProvider<MyProfile>((ref) {
  if (ref.watch(currentUserIdProvider) == null) throw _signedOut;
  return ref.watch(profileRepositoryProvider).fetchMyProfile();
}, retry: noAutomaticRetry);

/// Another student's public profile, loaded when a screen shows it.
final publicProfileProvider = FutureProvider.autoDispose
    .family<PublicProfile, String>((ref, userId) {
      if (ref.watch(currentUserIdProvider) == null) throw _signedOut;
      return ref.watch(profileRepositoryProvider).fetchPublicProfile(userId);
    }, retry: noAutomaticRetry);

/// Saves profile edits and refreshes everything that shows profile data.
class ProfileActions {
  ProfileActions(this._ref);

  final Ref _ref;

  /// Sends only [changes]; returns the saved profile.
  Future<MyProfile> update(Map<String, Object?> changes) async {
    final saved = await _ref
        .read(profileRepositoryProvider)
        .updateMyProfile(changes);
    _ref.invalidate(myProfileProvider);
    _ref.invalidate(publicProfileProvider(saved.userId));
    if (changes.containsKey('displayName') || changes.containsKey('fullName')) {
      // The home screen greets the user by name.
      await _ref.read(authControllerProvider.notifier).refreshUser();
    }
    return saved;
  }

  /// Uploads a new profile picture. If it fails, the server keeps the old one.
  Future<void> uploadAvatar(
    Uint8List png, {
    ProgressCallback? onProgress,
    CancelToken? cancelToken,
  }) async => _showNewAvatar(
    await _ref
        .read(profileRepositoryProvider)
        .uploadAvatar(png, onProgress: onProgress, cancelToken: cancelToken),
  );

  Future<void> removeAvatar() async =>
      _showNewAvatar(await _ref.read(profileRepositoryProvider).removeAvatar());

  Future<void> _showNewAvatar(MyProfile saved) async {
    _ref.invalidate(myProfileProvider);
    _ref.invalidate(publicProfileProvider(saved.userId));
    // The home screen shows the signed-in user's picture.
    await _ref.read(authControllerProvider.notifier).refreshUser();
  }
}

final profileActionsProvider = Provider<ProfileActions>(ProfileActions.new);
