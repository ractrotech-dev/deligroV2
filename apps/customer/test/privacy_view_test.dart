// The Privacy screen the four apps share, and where the Customer app shows it.

import 'package:deligro_customer/features/auth/login_screen.dart';
import 'package:deligro_customer/router.dart';
import 'package:deligro_customer/state/prefs.dart';
import 'package:deligro_customer/state/privacy.dart';
import 'package:deligro_customer/state/providers.dart';
import 'package:deligro_customer/theme/app_theme.dart';
import 'package:deligro_privacy/deligro_privacy.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import 'permission_gate_test.dart' show FakePhone;

/// `/api/privacy/*`, remembered.
class _Server {
  final sent = <String>[];
  PrivacyApiException? fails;
  Map<String, dynamic>? request;
  late final choices = [
    for (final c in customerPrivacy.consents)
      <String, dynamic>{
        'purpose': c.purpose, 'inUse': c.inUse, 'title': c.title, 'summary': c.summary, 'detail': c.detail,
        'whenOff': c.whenOff, 'version': c.version, 'granted': false,
      },
  ];

  late final api = PrivacyApi(
    get: (path) async {
      sent.add('GET $path');
      if (fails case final e?) throw e;
      return switch (path) {
        '/api/privacy/consent' => {'choices': choices},
        '/api/privacy/deletion' => {'request': request},
        _ => {'orders': <Object>[]},
      };
    },
    post: (path, body) async {
      sent.add('POST $path $body');
      if (fails case final e?) throw e;
      return {'ok': true, 'request': {'status': 'scheduled', 'dueAt': '2027-01-21T20:00:00Z'}};
    },
    delete: (path) async {
      sent.add('DELETE $path');
      return {'ok': true};
    },
  );
}

void main() {
  setUpAll(() => GoogleFonts.config.allowRuntimeFetching = false);

  final phone = FakePhone();
  PermissionGate gate(PrivacyRegistry r) =>
      PermissionGate(registry: r, device: phone, read: (_) => null, write: (_, _) async {}, post: (_) async {});

  Future<void> pump(
    WidgetTester tester,
    PrivacyRegistry registry,
    _Server server, {
    bool signedIn = true,
    Brightness b = Brightness.light,
    double scale = 1,
    SaveExport? save,
  }) async {
    tester.view.physicalSize = const Size(1080, 2340);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      MaterialApp(
        theme: buildTheme(b),
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(context).copyWith(textScaler: TextScaler.linear(scale)),
          child: child!,
        ),
        home: Scaffold(
          body: PrivacyView(
            gate: gate(registry),
            api: server.api,
            signedIn: signedIn,
            openPage: (_) {},
            saveExport: save ?? (_, _) async {},
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
  }

  Future<void> tap(WidgetTester tester, Finder f) async {
    await tester.ensureVisible(f);
    await tester.pumpAndSettle();
    await tester.tap(f);
    await tester.pumpAndSettle();
  }

  setUp(() => phone
    ..now = DeviceState.prompt
    ..asks = 0);

  for (final r in [customerPrivacy, vendorPrivacy, riderPrivacy, managerPrivacy]) {
    for (final (b, scale) in [(Brightness.light, 1.0), (Brightness.dark, 1.6)]) {
      testWidgets('${r.role}: every permission opens to its whole explanation (${b.name}, ${scale}x)', (tester) async {
        await pump(tester, r, _Server(), b: b, scale: scale);
        expect(find.text(privacyPromise), findsOneWidget);
        for (final p in r.permissions) {
          await tap(tester, find.byKey(Key('privacy-permission-${p.id}')));
          expect(find.text(p.why), findsWidgets, reason: p.id);
          expect(find.text(p.revoke), findsWidgets, reason: p.id);
        }
        await tap(tester, find.byKey(const Key('privacy-never')));
        expect(find.text(neverRequested.first.label), findsOneWidget);
        expect(tester.takeException(), isNull);
        expect(phone.asks, 0, reason: 'reading asks the phone for nothing');
      });
    }
  }

  testWidgets('a choice is off until switched on, and moves only when saved', (tester) async {
    final server = _Server();
    await pump(tester, customerPrivacy, server);
    final offers = find.byKey(const Key('consent-marketing_messages'));
    bool on() => tester.widget<SwitchListTile>(offers).value;
    expect(on(), isFalse);
    expect(find.byKey(const Key('consent-personalized_advertising')), findsNothing);
    await tap(tester, offers);
    expect(on(), isTrue);
    expect(server.sent.last, contains('purpose: marketing_messages, granted: true, version: 1'));

    server.fails = const PrivacyApiException(500, 'server_error');
    await tap(tester, offers);
    expect(on(), isTrue);
    expect(find.text("Couldn't save that. Try again."), findsOneWidget);
  });

  testWidgets("choices that can't be read show no switch and a way to try again", (tester) async {
    final server = _Server()..fails = const PrivacyApiException(0, 'network');
    await pump(tester, customerPrivacy, server);
    expect(find.byType(SwitchListTile), findsNothing);
    server.fails = null;
    await tap(tester, find.byKey(const Key('consent-retry')));
    expect(find.byType(SwitchListTile), findsNWidgets(customerPrivacy.consents.where((c) => c.inUse).length));
  });

  testWidgets('a copy of the information goes to the share sheet', (tester) async {
    String? name, json;
    await pump(tester, customerPrivacy, _Server(), save: (n, j) async => (name, json) = (n, j));
    await tap(tester, find.byKey(const Key('privacy-export')));
    expect(name, 'my-deligro-information.json');
    expect(json, contains('"orders"'));
  });

  testWidgets('closing the account is confirmed first, and can be taken back', (tester) async {
    final server = _Server();
    await pump(tester, customerPrivacy, server);
    await tap(tester, find.byKey(const Key('privacy-close-account')));
    await tap(tester, find.byKey(const Key('close-account-keep')));
    expect(server.sent.where((s) => s.startsWith('POST')), isEmpty);

    await tap(tester, find.byKey(const Key('privacy-close-account')));
    await tap(tester, find.byKey(const Key('close-account-confirm')));
    expect(server.sent.last, startsWith('POST /api/privacy/deletion'));
    // 20:00 UTC is already the next day in India.
    expect(find.textContaining('erased on 22 January 2027'), findsOneWidget);

    await tap(tester, find.byKey(const Key('privacy-keep-account')));
    expect(server.sent.last, 'DELETE /api/privacy/deletion');
    expect(find.byKey(const Key('privacy-close-account')), findsOneWidget);
  });

  testWidgets('an order on the way is said plainly', (tester) async {
    final server = _Server();
    await pump(tester, customerPrivacy, server);
    server.fails = const PrivacyApiException(409, 'order_in_progress');
    await tap(tester, find.byKey(const Key('privacy-close-account')));
    await tap(tester, find.byKey(const Key('close-account-confirm')));
    expect(find.textContaining('You have an order on the way'), findsOneWidget);
  });

  group('signed out', () {
    Future<ProviderContainer> open(WidgetTester tester, {({String? terms, String? privacy})? links}) async {
      tester.view.physicalSize = const Size(1080, 2340);
      tester.view.devicePixelRatio = 3;
      addTearDown(tester.view.reset);
      SharedPreferences.setMockInitialValues({});
      final client = SupabaseClient('http://localhost:1', 'k', authOptions: const AuthClientOptions(autoRefreshToken: false));
      final container = ProviderContainer(
        overrides: [
          prefsProvider.overrideWithValue(await SharedPreferences.getInstance()),
          supabaseProvider.overrideWithValue(client),
          userIdProvider.overrideWithValue(null),
          permissionDeviceProvider.overrideWithValue(phone),
          legalLinksProvider.overrideWith((_) async => links ?? (terms: null, privacy: null)),
        ],
      );
      addTearDown(container.dispose);
      await tester.pumpWidget(
        UncontrolledProviderScope(
          container: container,
          child: MaterialApp.router(theme: buildTheme(Brightness.light), routerConfig: container.read(routerProvider)),
        ),
      );
      await tester.pumpAndSettle();
      return container;
    }

    testWidgets('sign-in asks for no permission and leads to the Privacy screen', (tester) async {
      await open(tester);
      expect(find.byType(LoginScreen), findsOneWidget);
      expect(find.byKey(const Key('permission-enable')), findsNothing);
      expect(find.textContaining('By continuing you agree'), findsNothing);
      expect(find.textContaining('one-time code'), findsOneWidget);
      expect(phone.asks, 0);

      await tap(tester, find.byKey(const Key('login-privacy')));
      expect(find.text('Privacy & security'), findsOneWidget);
      expect(find.byType(PermissionList), findsOneWidget);
      // Nobody signed in: no choices, no account.
      expect(find.byType(SwitchListTile), findsNothing);
      expect(find.byKey(const Key('privacy-export')), findsNothing);
    });

    testWidgets('agreement is asked only to the documents that exist', (tester) async {
      await open(tester, links: (terms: null, privacy: 'https://example.com/p'));
      expect(find.byKey(const Key('login-policy')), findsOneWidget);
      expect(find.byKey(const Key('login-terms')), findsNothing);
    });
  });
}
