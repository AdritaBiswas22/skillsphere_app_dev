import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:skillsphere/core/constants/api_paths.dart';
import 'package:skillsphere/core/router/app_router.dart';

import '../../helpers/fakes.dart';
import '../../helpers/profile_fixtures.dart';
import '../../helpers/pump_app.dart';

void main() {
  late InMemoryTokenStorage storage;

  setUp(() => storage = signedInStorage());

  Future<void> openMyProfileFromHome(WidgetTester tester) async {
    await tapOn(tester, find.byKey(const Key('home.myProfile')));
    await settle(tester);
  }

  group('My profile', () {
    testWidgets(
      'is reachable from home and shows profile, private details and skills',
      (tester) async {
        final api = profileApi();
        await pumpApp(tester, storage: storage, adapter: api);

        await openMyProfileFromHome(tester);

        expect(find.text('My profile'), findsOneWidget);
        expect(find.byKey(const Key('profile.displayName')), findsOneWidget);
        expect(find.text('Maya F.'), findsOneWidget);
        expect(
          find.text('Maya Fernandes'),
          findsOneWidget,
        ); // legal name, own view only
        expect(
          find.text('CS student who loves teaching Python'),
          findsOneWidget,
        );
        expect(find.text('Northbridge University'), findsOneWidget);
        expect(
          find.text('maya.fernandes@student.northbridge.example'),
          findsOneWidget,
        );
        expect(find.text('Visible to other students'), findsOneWidget);
        expect(find.text('Computer Science'), findsOneWidget);
        expect(find.text('Undergraduate · Year 2'), findsOneWidget);
        expect(find.text('EN, BN'), findsOneWidget);
        expect(find.text('Python'), findsOneWidget);
        expect(find.text('Spanish'), findsOneWidget);
        expect(
          api.requests
              .where((r) => r.path == ApiPaths.myProfile)
              .single
              .authorization,
          'Bearer $accessToken1',
        );
      },
    );

    testWidgets('shows an error with a working "Try again"', (tester) async {
      var offline = true;
      final api = profileApi({
        ApiPaths.myProfile: (_) => offline
            ? const FakeResponse.offline()
            : FakeResponse(200, myProfileJson()),
      });
      await pumpApp(
        tester,
        storage: storage,
        adapter: api,
        goTo: Routes.myProfile,
      );

      expect(find.textContaining("Can't reach SkillSphere"), findsOneWidget);
      offline = false;
      await tapOn(tester, find.byKey(const Key('error.retry')));
      await settle(tester);

      expect(find.text('Maya F.'), findsOneWidget);
    });

    testWidgets('links to My skills and to the public preview', (tester) async {
      final api = profileApi({
        ApiPaths.publicProfile(myUserId): (_) => FakeResponse(
          200,
          publicProfileJson(userId: myUserId, displayName: 'Maya F.'),
        ),
      });
      await pumpApp(tester, storage: storage, adapter: api);
      await openMyProfileFromHome(tester);

      await tapOn(tester, find.byKey(const Key('profile.preview')));
      await settle(tester);
      expect(find.text('Your public profile'), findsOneWidget);
      expect(
        find.byKey(const Key('publicProfile.previewBanner')),
        findsOneWidget,
      );

      await tester.pageBack();
      await settle(tester);
      await tapOn(tester, find.byKey(const Key('profile.manageSkills')));
      await settle(tester);
      expect(find.text('My skills'), findsOneWidget);
    });
  });

  group('Edit profile', () {
    testWidgets('sends only the changed fields, then shows the saved profile', (
      tester,
    ) async {
      var saved = false;
      final api = profileApi({
        ApiPaths.myProfile: (r) {
          if (r.method == 'PATCH') saved = true;
          return FakeResponse(
            200,
            saved
                ? myProfileJson(
                    displayName: 'Maya the Tutor',
                    isDiscoverable: false,
                    overrides: {'headline': null, 'yearOfStudy': 3},
                  )
                : myProfileJson(),
          );
        },
      });
      await pumpApp(tester, storage: storage, adapter: api);
      await openMyProfileFromHome(tester);
      await tapOn(tester, find.byKey(const Key('profile.edit')));
      await settle(tester);

      await typeInto(tester, 'editProfile.displayName', '  Maya   the Tutor ');
      await typeInto(tester, 'editProfile.headline', '   ');
      await typeInto(tester, 'editProfile.languages', 'EN, bn, en');
      await tapOn(tester, find.byKey(const Key('editProfile.yearOfStudy')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Year 3').last);
      await tester.pumpAndSettle();
      await tapOn(tester, find.byKey(const Key('editProfile.discoverable')));
      await tester.pumpAndSettle();
      await tapOn(tester, find.byKey(const Key('editProfile.save')));
      await settle(tester);

      final patch = api.requests.singleWhere((r) => r.method == 'PATCH');
      expect(patch.data, {
        'displayName': 'Maya the Tutor',
        'headline': null,
        'yearOfStudy': 3,
        'isDiscoverable': false,
      });
      expect(find.text('Profile updated.'), findsOneWidget);
      expect(find.text('My profile'), findsOneWidget);
      expect(find.text('Maya the Tutor'), findsOneWidget);
      expect(find.text('Hidden from other students'), findsOneWidget);
      // The name changed, so the signed-in user is re-read for the home greeting.
      expect(api.count(ApiPaths.me), 2);
    });

    testWidgets('checks the form before sending', (tester) async {
      final api = profileApi();
      await pumpApp(
        tester,
        storage: storage,
        adapter: api,
        goTo: Routes.editProfile,
      );

      await typeInto(tester, 'editProfile.displayName', 'A');
      await typeInto(tester, 'editProfile.fullName', '');
      await typeInto(tester, 'editProfile.languages', 'english');
      await typeInto(tester, 'editProfile.timezone', '+05:30');
      await tapOn(tester, find.byKey(const Key('editProfile.save')));
      await tester.pumpAndSettle();

      expect(find.text('Use at least 2 characters.'), findsOneWidget);
      expect(find.text('Enter your full name.'), findsOneWidget);
      expect(find.textContaining('"english"'), findsOneWidget);
      expect(
        find.textContaining('Europe/London or Asia/Dhaka'),
        findsOneWidget,
      );
      expect(api.requests.where((r) => r.method == 'PATCH'), isEmpty);
    });

    testWidgets(
      'shows server validation errors with field labels and keeps the input',
      (tester) async {
        final api = profileApi({
          ApiPaths.myProfile: (r) => r.method == 'PATCH'
              ? const FakeResponse(400, {
                  'statusCode': 400,
                  'error': 'Bad Request',
                  'message': [
                    'timezone must be an IANA time zone such as "Europe/London"',
                  ],
                  'path': '/api/v1/profiles/me',
                  'timestamp': '2026-12-01T00:00:00.000Z',
                })
              : FakeResponse(200, myProfileJson()),
        });
        await pumpApp(
          tester,
          storage: storage,
          adapter: api,
          goTo: Routes.editProfile,
        );

        await typeInto(tester, 'editProfile.timezone', 'Mars/Olympus');
        await tapOn(tester, find.byKey(const Key('editProfile.save')));
        await settle(tester);

        expect(find.byKey(const Key('editProfile.error')), findsOneWidget);
        expect(
          find.textContaining('Time zone must be an IANA time zone'),
          findsOneWidget,
        );
        expect(find.text('Mars/Olympus'), findsOneWidget);
        expect(find.text('Edit profile'), findsOneWidget);
      },
    );

    testWidgets('saving without changes sends nothing', (tester) async {
      final api = profileApi();
      await pumpApp(tester, storage: storage, adapter: api);
      await openMyProfileFromHome(tester);
      await tapOn(tester, find.byKey(const Key('profile.editButton')));
      await settle(tester);

      await tapOn(tester, find.byKey(const Key('editProfile.save')));
      await settle(tester);

      expect(api.requests.where((r) => r.method == 'PATCH'), isEmpty);
      expect(find.text('No changes to save.'), findsOneWidget);
      expect(find.text('My profile'), findsOneWidget);
    });
  });

  testWidgets('opened directly (e.g. from a link), saving goes to My profile', (
    tester,
  ) async {
    final api = profileApi({
      ApiPaths.myProfile: (r) =>
          FakeResponse(200, myProfileJson(isDiscoverable: r.method != 'PATCH')),
    });
    await pumpApp(
      tester,
      storage: storage,
      adapter: api,
      goTo: Routes.editProfile,
    );

    await tapOn(tester, find.byKey(const Key('editProfile.discoverable')));
    await tester.pumpAndSettle();
    await tapOn(tester, find.byKey(const Key('editProfile.save')));
    await settle(tester);

    expect(tester.takeException(), isNull);
    expect(find.text('My profile'), findsOneWidget);
  });

  group('Public profile', () {
    testWidgets("shows another student's public details and skills only", (
      tester,
    ) async {
      final api = profileApi({
        ApiPaths.publicProfile(otherUserId): (_) =>
            FakeResponse(200, publicProfileJson()),
      });
      await pumpApp(
        tester,
        storage: storage,
        adapter: api,
        goTo: Routes.student(otherUserId),
      );

      expect(find.text('Student profile'), findsOneWidget);
      expect(find.text('Leo K.'), findsOneWidget);
      expect(find.text('Physics student who tutors maths'), findsOneWidget);
      expect(find.text('Can teach'), findsOneWidget);
      expect(find.text('Wants to learn'), findsOneWidget);
      expect(find.text('Python'), findsOneWidget);
      expect(
        find.byKey(const Key('publicProfile.previewBanner')),
        findsNothing,
      );
      expect(find.textContaining('@'), findsNothing); // no email anywhere
      expect(
        find.byKey(const Key('skills.remove.listing-teach-python')),
        findsNothing,
      ); // read-only
    });

    testWidgets('a hidden or unknown profile shows "not available"', (
      tester,
    ) async {
      final api = profileApi({
        ApiPaths.publicProfile(otherUserId): (_) => FakeResponse(
          404,
          errorJson(404, 'PROFILE_NOT_FOUND', 'Profile not found.'),
        ),
      });
      await pumpApp(
        tester,
        storage: storage,
        adapter: api,
        goTo: Routes.student(otherUserId),
      );

      expect(find.byKey(const Key('publicProfile.notFound')), findsOneWidget);
      expect(find.text('Profile not available'), findsOneWidget);
    });
  });

  group('navigation and sessions', () {
    testWidgets('profile screens need sign-in and the link is kept for later', (
      tester,
    ) async {
      final api = profileApi();
      await pumpApp(
        tester,
        storage: InMemoryTokenStorage(),
        adapter: api,
        goTo: Routes.myProfile,
      );

      expect(find.byKey(const Key('login.submit')), findsOneWidget);
      expect(api.count(ApiPaths.myProfile), 0);
    });

    testWidgets('an ended session on a profile screen returns to sign-in', (
      tester,
    ) async {
      var sessionValid = true;
      final api = profileApi({
        ApiPaths.myProfile: (_) => sessionValid
            ? FakeResponse(200, myProfileJson())
            : FakeResponse(401, errorJson(401, 'ACCESS_TOKEN_EXPIRED')),
        ApiPaths.refresh: (_) =>
            FakeResponse(401, errorJson(401, 'REFRESH_TOKEN_REUSED')),
      });
      await pumpApp(
        tester,
        storage: storage,
        adapter: api,
        goTo: Routes.myProfile,
      );
      expect(find.text('Maya F.'), findsOneWidget);

      sessionValid = false;
      await tester.fling(
        find.byType(ListView).first,
        const Offset(0, 400),
        1000,
      );
      await settle(tester);

      expect(find.byKey(const Key('login.sessionExpired')), findsOneWidget);
      expect(storage.refreshToken, isNull);
    });
  });
}
