import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:image_picker/image_picker.dart';

/// Opens the phone's own gallery or camera. The app only gets the one photo
/// the student chooses. The gallery needs no permission. The camera does on
/// Android, because video classes declare it: the system asks once.
class PhotoPicker {
  final _picker = ImagePicker();

  /// The chosen photo, or null if the student went back without one.
  Future<Uint8List?> pick({required bool camera}) async {
    final photo = await _picker.pickImage(
      source: camera ? ImageSource.camera : ImageSource.gallery,
      preferredCameraDevice: CameraDevice.front,
      // Phone photos are far larger than a profile picture needs.
      maxWidth: 2048,
      maxHeight: 2048,
      requestFullMetadata: false,
    );
    return photo?.readAsBytes();
  }

  /// Android may close the app while the camera is open. This returns the
  /// photo that was taken then, once.
  Future<Uint8List?> recover() async {
    if (kIsWeb || defaultTargetPlatform != TargetPlatform.android) return null;
    try {
      final lost = await _picker.retrieveLostData();
      return await lost.file?.readAsBytes();
    } on Object {
      return null;
    }
  }
}

final photoPickerProvider = Provider<PhotoPicker>((ref) => PhotoPicker());
