import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import '../../../../core/errors/api_exception.dart';
import '../../../../core/errors/friendly_error.dart';
import '../../../../shared/widgets/student_avatar.dart';
import '../../application/photo_picker.dart';
import '../../application/profile_providers.dart';
import '../../data/profile_models.dart';
import '../avatar_photo_screen.dart';

enum _Choice { gallery, camera, remove }

/// The student's own picture with a camera icon. Tapping it offers a new photo
/// from the gallery or camera, or removing the picture.
class AvatarEditor extends ConsumerStatefulWidget {
  const AvatarEditor({required this.profile, super.key});

  final MyProfile profile;

  @override
  ConsumerState<AvatarEditor> createState() => _AvatarEditorState();
}

class _AvatarEditorState extends ConsumerState<AvatarEditor> {
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    ref.read(photoPickerProvider).recover().then(_open);
  }

  Future<void> _change() async {
    final choice = await showModalBottomSheet<_Choice>(
      context: context,
      showDragHandle: true,
      builder: (context) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            _option(
              context,
              _Choice.gallery,
              Icons.photo_library_outlined,
              'Choose from gallery',
            ),
            _option(
              context,
              _Choice.camera,
              Icons.photo_camera_outlined,
              'Take a photo',
            ),
            if (widget.profile.avatarUrl != null)
              _option(
                context,
                _Choice.remove,
                Icons.delete_outline_rounded,
                'Remove picture',
              ),
          ],
        ),
      ),
    );
    if (choice == null || !mounted) return;
    setState(() => _busy = true);
    try {
      if (choice == _Choice.remove) {
        await _remove();
      } else {
        final photo = await ref
            .read(photoPickerProvider)
            .pick(camera: choice == _Choice.camera);
        await _open(photo);
      }
    } on ApiException catch (error) {
      _say(friendlyErrorText(error));
    } on PlatformException catch (error) {
      _say(
        choice != _Choice.camera
            ? "The gallery can't be opened."
            : error.code == 'camera_access_denied'
            ? 'SkillSphere may not use the camera. Allow it in your phone’s '
                  'Settings › Apps › SkillSphere › Permissions, or choose a '
                  'photo from the gallery.'
            : "The camera can't be opened.",
      );
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Widget _option(
    BuildContext context,
    _Choice choice,
    IconData icon,
    String label,
  ) => ListTile(
    key: Key('avatar.${choice.name}'),
    leading: Icon(icon),
    title: Text(label),
    onTap: () => Navigator.pop(context, choice),
  );

  /// Crop, preview and upload. Nothing changes if the student goes back.
  Future<void> _open(Uint8List? photo) async {
    if (photo == null || !mounted) return;
    final saved = await Navigator.of(context).push<bool>(
      MaterialPageRoute(builder: (_) => AvatarPhotoScreen(photo: photo)),
    );
    if (saved == true) _say('Profile picture updated.');
  }

  Future<void> _remove() async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Remove your picture?'),
        content: const Text('Other students will see your initial instead.'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('Keep it'),
          ),
          FilledButton(
            key: const Key('avatar.confirmRemove'),
            onPressed: () => Navigator.pop(context, true),
            child: const Text('Remove'),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;
    await ref.read(profileActionsProvider).removeAvatar();
    _say('Profile picture removed.');
  }

  void _say(String message) {
    if (!mounted) return;
    ScaffoldMessenger.of(context)
        .showSnackBar(SnackBar(content: Text(message)));
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Semantics(
      button: true,
      label: 'Change profile picture',
      excludeSemantics: true,
      onTap: _busy ? null : _change,
      child: GestureDetector(
        key: const Key('avatar.change'),
        onTap: _busy ? null : _change,
        child: Stack(
          children: [
            StudentAvatar(
              name: widget.profile.displayName,
              imageUrl: widget.profile.avatarUrl,
              radius: 48,
            ),
            Positioned(
              right: 0,
              bottom: 0,
              child: CircleAvatar(
                radius: 16,
                backgroundColor: scheme.surface,
                child: CircleAvatar(
                  radius: 14,
                  backgroundColor: scheme.primary,
                  foregroundColor: scheme.onPrimary,
                  child: const Icon(Icons.photo_camera_rounded, size: 16),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
