import 'dart:ui' as ui;

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:skillsphere/core/constants/api_paths.dart';
import 'package:skillsphere/core/router/app_router.dart';
import 'package:skillsphere/features/profile/application/photo_picker.dart';
import 'package:skillsphere/shared/widgets/student_avatar.dart';

import '../../helpers/fakes.dart';
import '../../helpers/profile_fixtures.dart';
import '../../helpers/pump_app.dart';

class FakePhotoPicker implements PhotoPicker {
  Uint8List? photo;
  Uint8List? lost;
  bool fails = false;

  /// What [fails] throws (the code image_picker uses).
  String failure = 'no_available_camera';
  final List<String> opened = [];

  @override
  Future<Uint8List?> pick({required bool camera}) async {
    opened.add(camera ? 'camera' : 'gallery');
    if (fails) throw PlatformException(code: failure);
    return photo;
  }

  @override
  Future<Uint8List?> recover() async {
    final photo = lost;
    lost = null;
    return photo;
  }
}

/// A photo whose first half (left, or top if it is tall) is red, the rest blue.
Future<Uint8List> photoPng(int width, int height) async {
  final size = Size(width.toDouble(), height.toDouble());
  final half = width > height
      ? Size(width / 2, size.height)
      : Size(size.width, height / 2);
  final recorder = ui.PictureRecorder();
  Canvas(recorder)
    ..drawRect(Offset.zero & size, Paint()..color = const Color(0xFF0000FF))
    ..drawRect(Offset.zero & half, Paint()..color = const Color(0xFFFF0000));
  final image = await recorder.endRecording().toImage(width, height);
  final png = await image.toByteData(format: ui.ImageByteFormat.png);
  return png!.buffer.asUint8List();
}

/// Real photo decoding and fake server answers need real time, while a spinner
/// turns: lets both move on in turns, then waits for the screen to be still.
Future<void> work(WidgetTester tester) async {
  for (var i = 0; i < 15; i++) {
    await tester.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 15)),
    );
    await tester.pump(const Duration(milliseconds: 100));
  }
  await settle(tester);
}

void main() {
  const oldUrl = '/media/portraits/maya.jpg';
  const newUrl = '/media/avatars/new.jpg';

  late FakePhotoPicker picker;
  late String? avatar;
  late FakeResponse Function(RecordedRequest r)? upload;
  late FakeHttpAdapter api;

  Future<void> open(WidgetTester tester, [String? route]) async {
    picker.photo ??= await tester.runAsync(() => photoPng(400, 200));
    api = profileApi({
      ApiPaths.me: (_) => FakeResponse(200, {
        ...userJson(),
        'profile': {
          ...userJson()['profile'] as Map<String, dynamic>,
          'avatarUrl': avatar,
        },
      }),
      ApiPaths.myProfile: (_) =>
          FakeResponse(200, myProfileJson(overrides: {'avatarUrl': avatar})),
      ApiPaths.myAvatar: (r) {
        final answer = upload?.call(r);
        if (answer != null) return answer;
        avatar = r.method == 'DELETE' ? null : newUrl;
        return FakeResponse(
          200,
          myProfileJson(overrides: {'avatarUrl': avatar}),
        );
      },
    });
    await pumpApp(
      tester,
      storage: signedInStorage(),
      adapter: api,
      overrides: [photoPickerProvider.overrideWithValue(picker)],
    );
    if (route != null) {
      router(tester).go(route);
      await work(tester);
    }
  }

  Future<void> tapKey(WidgetTester tester, String key) async {
    await tapOn(tester, find.byKey(Key(key)));
    await work(tester);
  }

  Future<void> choose(WidgetTester tester, String option) async {
    await tapKey(tester, 'avatar.change');
    await tapKey(tester, 'avatar.$option');
  }

  String? shown(WidgetTester tester) =>
      tester.widget<StudentAvatar>(find.byType(StudentAvatar).first).imageUrl;

  setUp(() {
    picker = FakePhotoPicker();
    avatar = oldUrl;
    upload = null;
  });

  testWidgets('a new photo is cropped, previewed, uploaded and shown', (
    tester,
  ) async {
    await open(tester);
    expect(shown(tester), oldUrl); // Home
    await tapKey(tester, 'home.myProfile');
    await choose(tester, 'gallery');

    expect(find.text('Move and zoom'), findsOneWidget);
    await tapKey(tester, 'avatar.preview');
    expect(find.text('Preview'), findsOneWidget);
    expect(api.count(ApiPaths.myAvatar), 0); // Nothing is sent before saving.
    await tapKey(tester, 'avatar.save');

    final request = api.requests.singleWhere(
      (r) => r.path == ApiPaths.myAvatar,
    );
    expect(request.method, 'PUT');
    expect(request.authorization, 'Bearer $accessToken1');

    // A square from the middle of the photo: red on the left, blue on the right.
    await tester.runAsync(() async {
      final codec = await ui.instantiateImageCodec(request.data! as Uint8List);
      final image = (await codec.getNextFrame()).image;
      expect((image.width, image.height), (720, 720));
      final pixels = (await image.toByteData())!;
      int red(int x) => pixels.getUint8((360 * 720 + x) * 4);
      expect([red(10), red(340), red(380), red(710)], [255, 255, 0, 0]);
    });

    expect(find.text('Profile picture updated.'), findsOneWidget);
    expect(find.text('My profile'), findsOneWidget);
    expect(shown(tester), newUrl);
    await tester.pageBack();
    await settle(tester);
    expect(shown(tester), newUrl); // Home
  });

  testWidgets('moving the photo changes what is cropped', (tester) async {
    await open(tester, Routes.myProfile);
    for (final (width, height, move) in [
      (400, 200, const Offset(300, 0)),
      (200, 400, const Offset(0, 300)),
    ]) {
      picker.photo = await tester.runAsync(() => photoPng(width, height));
      await choose(tester, 'camera');
      await tester.timedDrag(
        find.byKey(const Key('avatar.crop')),
        move,
        const Duration(milliseconds: 500),
      );
      await tester.pumpAndSettle();
      await tapKey(tester, 'avatar.preview');
      await tapKey(tester, 'avatar.save');

      final sent = api.requests.lastWhere((r) => r.path == ApiPaths.myAvatar);
      await tester.runAsync(() async {
        final codec = await ui.instantiateImageCodec(sent.data! as Uint8List);
        final pixels = (await (await codec.getNextFrame()).image.toByteData())!;
        // The first half of the photo is red, and now it fills the square.
        expect(pixels.getUint8((700 * 720 + 700) * 4), 255);
      });
    }
    expect(picker.opened, ['camera', 'camera']);
  });

  testWidgets('a failed upload keeps the picture and can be tried again', (
    tester,
  ) async {
    final answers = [
      const FakeResponse.offline(),
      const FakeResponse(413, {
        'message': 'This picture is too big. The limit is 5 MB.',
        'code': 'IMAGE_TOO_LARGE',
      }),
      const FakeResponse(400, {
        'message': "This file can't be used.",
        'code': 'INVALID_IMAGE',
      }),
    ];
    upload = (_) => answers.isEmpty
        ? FakeResponse(200, myProfileJson())
        : answers.removeAt(0);
    await open(tester, Routes.myProfile);
    await choose(tester, 'gallery');
    await tapKey(tester, 'avatar.preview');

    for (final message in [
      "Can't reach SkillSphere",
      'too big',
      "can't be used",
    ]) {
      await tapKey(tester, 'avatar.save');
      expect(find.textContaining(message), findsOneWidget);
      expect(find.textContaining('has not changed'), findsOneWidget);
    }

    await tapKey(tester, 'avatar.adjust');
    await tester.pageBack();
    await settle(tester);
    expect(shown(tester), oldUrl);
  });

  testWidgets('shows progress, and cancelling keeps the picture', (
    tester,
  ) async {
    upload = (_) => const FakeResponse.offline(Duration(seconds: 1));
    await open(tester, Routes.myProfile);
    await choose(tester, 'gallery');
    await tapKey(tester, 'avatar.preview');
    await tester.tap(find.byKey(const Key('avatar.save')));
    await tester.pump();
    expect(find.byKey(const Key('avatar.progress')), findsOneWidget);
    expect(find.text('Uploading… 0%'), findsOneWidget);

    await tester.tap(find.byKey(const Key('avatar.cancel')));
    await work(tester);
    expect(find.textContaining('Upload cancelled'), findsOneWidget);
    expect(avatar, oldUrl);
  });

  testWidgets('a picture can be removed after confirming', (tester) async {
    await open(tester, Routes.myProfile);
    await choose(tester, 'remove');
    await tester.tap(find.text('Keep it'));
    await settle(tester);
    expect(api.count(ApiPaths.myAvatar), 0);

    await choose(tester, 'remove');
    await tapKey(tester, 'avatar.confirmRemove');
    expect(find.text('Profile picture removed.'), findsOneWidget);
    expect(shown(tester), isNull);

    await tapKey(tester, 'avatar.change');
    expect(find.byKey(const Key('avatar.remove')), findsNothing);
  });

  testWidgets('typed text survives changing the picture while editing', (
    tester,
  ) async {
    await open(tester, Routes.editProfile);
    await typeInto(tester, 'editProfile.headline', 'Not saved yet');
    await choose(tester, 'gallery');
    await tapKey(tester, 'avatar.preview');
    await tapKey(tester, 'avatar.save');
    expect(shown(tester), newUrl);
    expect(find.text('Not saved yet'), findsOneWidget);
  });

  testWidgets('going back, a damaged photo and a missing camera are harmless', (
    tester,
  ) async {
    await open(tester, Routes.myProfile);
    final photo = picker.photo;

    picker.photo = null;
    await choose(tester, 'gallery');
    expect(find.text('My profile'), findsOneWidget);

    picker.photo = Uint8List.fromList([1, 2, 3]);
    await choose(tester, 'gallery');
    expect(find.textContaining("can't be opened"), findsOneWidget);
    await tester.pageBack();
    await settle(tester);

    picker
      ..photo = photo
      ..fails = true;
    await choose(tester, 'camera');
    expect(find.text("The camera can't be opened."), findsOneWidget);
    expect(shown(tester), oldUrl);
    expect(api.count(ApiPaths.myAvatar), 0);
  });

  testWidgets('a refused camera explains where to allow it', (tester) async {
    await open(tester, Routes.myProfile);
    picker
      ..fails = true
      ..failure = 'camera_access_denied';
    await choose(tester, 'camera');
    expect(
      find.textContaining('Settings › Apps › SkillSphere'),
      findsOneWidget,
    );
    expect(
      find.textContaining('choose a photo from the gallery'),
      findsOneWidget,
    );
    expect(api.count(ApiPaths.myAvatar), 0);
  });

  testWidgets('a photo taken while Android closed the app is offered again', (
    tester,
  ) async {
    picker.lost = await tester.runAsync(() => photoPng(200, 400));
    await open(tester, Routes.myProfile);
    expect(find.text('Move and zoom'), findsOneWidget);
  });
}
