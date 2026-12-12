import 'dart:math';
import 'dart:ui' as ui;

import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/errors/api_exception.dart';
import '../../../core/errors/friendly_error.dart';
import '../../../core/theme/app_theme.dart';
import '../../../shared/widgets/async_views.dart';
import '../../../shared/widgets/feedback.dart';
import '../application/profile_providers.dart';

/// Width and height of the uploaded picture. Even without any compression it
/// stays far below the server's 5 MB.
const _pictureSize = 720;

/// Crop a photo, preview it, then upload it as the profile picture.
/// Closes with `true` once it is saved.
class AvatarPhotoScreen extends ConsumerStatefulWidget {
  const AvatarPhotoScreen({required this.photo, super.key});

  final Uint8List photo;

  @override
  ConsumerState<AvatarPhotoScreen> createState() => _AvatarPhotoScreenState();
}

class _AvatarPhotoScreenState extends ConsumerState<AvatarPhotoScreen> {
  final _cropKey = GlobalKey();
  ui.Image? _photo;

  /// The cropped picture. Set = the preview is shown.
  Uint8List? _cropped;

  /// Running upload and how much was sent (0 to 1).
  CancelToken? _upload;
  double _sent = 0;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final codec = await ui.instantiateImageCodec(widget.photo);
      final frame = await codec.getNextFrame();
      codec.dispose();
      if (!mounted) return frame.image.dispose();
      setState(() => _photo = frame.image);
    } on Object {
      if (!mounted) return;
      setState(
        () => _error = "This photo can't be opened. Please choose another one.",
      );
    }
  }

  @override
  void dispose() {
    _upload?.cancel();
    _photo?.dispose();
    super.dispose();
  }

  Future<void> _crop() async {
    final box =
        _cropKey.currentContext!.findRenderObject()! as RenderRepaintBoundary;
    final image = await box.toImage(pixelRatio: _pictureSize / box.size.width);
    final png = await image.toByteData(format: ui.ImageByteFormat.png);
    image.dispose();
    if (mounted) setState(() => _cropped = png!.buffer.asUint8List());
  }

  Future<void> _save() async {
    final upload = CancelToken();
    setState(() {
      _upload = upload;
      _sent = 0;
      _error = null;
    });
    try {
      await ref
          .read(profileActionsProvider)
          .uploadAvatar(
            _cropped!,
            cancelToken: upload,
            onProgress: (sent, total) {
              if (mounted && total > 0) setState(() => _sent = sent / total);
            },
          );
      if (mounted) Navigator.pop(context, true);
    } on ApiException catch (error) {
      if (!mounted) return;
      setState(() {
        _upload = null;
        _error = error.type == ApiErrorType.cancelled
            ? 'Upload cancelled. Your picture has not changed.'
            : '${friendlyErrorText(error)}\nYour picture has not changed.';
      });
    }
  }

  void _adjust() => setState(() {
    _cropped = null;
    _error = null;
  });

  @override
  Widget build(BuildContext context) {
    final preview = _cropped != null;
    return PopScope(
      canPop: !preview,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop && _upload == null) _adjust();
      },
      child: Scaffold(
        appBar: AppBar(title: Text(preview ? 'Preview' : 'Move and zoom')),
        body: SafeArea(
          child: Padding(
            padding: const EdgeInsets.all(AppSpacing.lg),
            child: !preview && _photo != null
                ? _cropStep(_photo!)
                : ListView(
                    children: [
                      ReadableWidth(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            if (preview)
                              ..._previewStep()
                            else if (_error == null)
                              const LoadingView(),
                            if (_error != null) ...[
                              const SizedBox(height: AppSpacing.md),
                              StatusBanner(
                                key: const Key('avatar.error'),
                                message: _error!,
                              ),
                            ],
                          ],
                        ),
                      ),
                    ],
                  ),
          ),
        ),
      ),
    );
  }

  /// Not in a scrolling list: that would take the finger movements away from
  /// the photo.
  Widget _cropStep(ui.Image photo) => Column(
    children: [
      Expanded(
        child: Center(
          child: AspectRatio(
            aspectRatio: 1,
            child: LayoutBuilder(
              builder: (context, constraints) => Stack(
                children: [
                  RepaintBoundary(
                    key: _cropKey,
                    child: _MovablePhoto(
                      // Starts in the middle again when the phone is turned.
                      key: ValueKey(constraints.maxWidth),
                      photo: photo,
                      side: constraints.maxWidth,
                    ),
                  ),
                  // Darkens the corners, which a round picture doesn't show.
                  const Positioned.fill(
                    child: IgnorePointer(
                      child: DecoratedBox(
                        decoration: ShapeDecoration(
                          shape: _OutsideCircle(),
                          color: Color(0x99000000),
                        ),
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
      const SizedBox(height: AppSpacing.md),
      const Text(
        'Drag to move the photo. Pinch with two fingers to zoom.',
        textAlign: TextAlign.center,
      ),
      const SizedBox(height: AppSpacing.lg),
      SizedBox(
        width: double.infinity,
        child: PrimaryButton(
          key: const Key('avatar.preview'),
          label: 'Preview',
          onPressed: _crop,
        ),
      ),
    ],
  );

  List<Widget> _previewStep() {
    final uploading = _upload != null;
    return [
      Center(
        child: CircleAvatar(
          radius: 110,
          foregroundImage: MemoryImage(_cropped!),
        ),
      ),
      const SizedBox(height: AppSpacing.lg),
      if (uploading) ...[
        LinearProgressIndicator(
          key: const Key('avatar.progress'),
          value: _sent < 1 ? _sent : null,
        ),
        const SizedBox(height: AppSpacing.sm),
        Text(
          _sent < 1 ? 'Uploading… ${(_sent * 100).round()}%' : 'Saving…',
          textAlign: TextAlign.center,
        ),
        const SizedBox(height: AppSpacing.md),
        OutlinedButton(
          key: const Key('avatar.cancel'),
          // Once everything is sent, the server is already saving it.
          onPressed: _sent < 1 ? _upload!.cancel : null,
          child: const Text('Cancel upload'),
        ),
      ] else ...[
        PrimaryButton(
          key: const Key('avatar.save'),
          label: 'Save picture',
          onPressed: _save,
        ),
        const SizedBox(height: AppSpacing.sm),
        OutlinedButton(
          key: const Key('avatar.adjust'),
          onPressed: _adjust,
          child: const Text('Adjust'),
        ),
      ],
    ];
  }
}

/// The photo in a square of [side] pixels. Its shorter side fills the square.
class _MovablePhoto extends StatefulWidget {
  const _MovablePhoto({required this.photo, required this.side, super.key});

  final ui.Image photo;
  final double side;

  @override
  State<_MovablePhoto> createState() => _MovablePhotoState();
}

class _MovablePhotoState extends State<_MovablePhoto> {
  late final Size _size =
      Size(widget.photo.width.toDouble(), widget.photo.height.toDouble()) *
      (widget.side / min(widget.photo.width, widget.photo.height));
  late final _position = TransformationController(
    Matrix4.translationValues(
      (widget.side - _size.width) / 2,
      (widget.side - _size.height) / 2,
      0,
    ),
  );

  @override
  void dispose() {
    _position.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => InteractiveViewer(
    key: const Key('avatar.crop'),
    transformationController: _position,
    constrained: false,
    minScale: 1,
    maxScale: 5,
    child: RawImage(
      image: widget.photo,
      width: _size.width,
      height: _size.height,
      fit: BoxFit.fill,
      filterQuality: FilterQuality.medium,
    ),
  );
}

/// A square with a round hole.
class _OutsideCircle extends ShapeBorder {
  const _OutsideCircle();

  @override
  EdgeInsetsGeometry get dimensions => EdgeInsets.zero;

  @override
  Path getInnerPath(Rect rect, {TextDirection? textDirection}) =>
      getOuterPath(rect);

  @override
  Path getOuterPath(Rect rect, {TextDirection? textDirection}) => Path()
    ..fillType = PathFillType.evenOdd
    ..addRect(rect)
    ..addOval(rect);

  @override
  void paint(Canvas canvas, Rect rect, {TextDirection? textDirection}) {}

  @override
  ShapeBorder scale(double t) => this;
}
