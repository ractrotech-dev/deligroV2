// The whole rider app over fakes, and every screen, sheet and dialog to look at
// in it. Used by text_scale_test.dart (does anything overflow?) and by
// ../test_screens/screens_test.dart (pictures, to see how it looks).
import 'dart:async';
import 'dart:convert';
import 'dart:math' as math;

import 'package:deligro_rider/core/api.dart';
import 'package:deligro_rider/core/location_service.dart';
import 'package:deligro_rider/core/navigation_launcher.dart';
import 'package:deligro_rider/core/ring.dart';
import 'package:deligro_rider/core/routing.dart';
import 'package:deligro_rider/core/sos_queue.dart';
import 'package:deligro_rider/core/update_check.dart';
import 'package:deligro_rider/data/wallet_change_repository.dart';
import 'package:deligro_rider/features/delivery/proof_photo.dart';
import 'package:deligro_rider/features/delivery/route_map.dart';
import 'package:deligro_rider/features/help/attachments.dart';
import 'package:deligro_rider/features/help/signed_photo.dart';
import 'package:deligro_rider/models/rider_me.dart';
import 'package:deligro_rider/router.dart';
import 'package:deligro_rider/state/cash.dart';
import 'package:deligro_rider/state/earnings.dart';
import 'package:deligro_rider/state/festival.dart';
import 'package:deligro_rider/state/insights.dart';
import 'package:deligro_rider/state/jobs.dart';
import 'package:deligro_rider/state/prefs.dart';
import 'package:deligro_rider/state/profile.dart';
import 'package:deligro_rider/state/providers.dart';
import 'package:deligro_rider/state/safety.dart';
import 'package:deligro_rider/state/support.dart';
import 'package:deligro_rider/theme/app_theme.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:geolocator/geolocator.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import 'fake_geolocator.dart';
import 'scale_world.dart';

const _riderId = 'rider-1';
const _activeDeliveryId = 'f2000000-0000-4000-8000-000000000001';

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

/// [scroll] counts the scroll steps so far; 0 is the first look.
typedef LookAt = Future<void> Function(String step, int scroll);

/// How `/api/rider/me` answers.
enum MeAnswer { rider, loading, failing, notRider, needsUpdate, suspended, rejected }

/// The rider's availability row.
enum Avail { online, offline, onBreak, untilResumed, stale }

class ScaleSetup {
  final world = ScaleWorld();
  bool signedIn = true;
  MeAnswer me = MeAnswer.rider;
  Avail avail = Avail.online;
  bool activeDelivery = false;

  /// The Salary tab: switched off for riders today (docs/RULE-BOOK.md), kept
  /// behind its switch.
  bool salary = true;
  AppUpdate? update;
  Map<String, Object> prefs = {};

  /// `/api/rider/me` stops answering after the first time (the offline banner).
  bool meDropsLater = false;
  int _meCalls = 0;

  /// What `/api/auth/otp/request` answers.
  (int, Object) otpAnswer = (200, {'devMode': true, 'devCode': '123456'});

  Map<String, dynamic> availability(DateTime now) => {
    'isOnline': avail != Avail.offline,
    'breakUntil': switch (avail) {
      Avail.onBreak => now.add(const Duration(minutes: 45)).toUtc().toIso8601String(),
      Avail.untilResumed => '9999-12-31T00:00:00.000Z',
      _ => null,
    },
    'onlineSince': now.subtract(const Duration(hours: 11, minutes: 58)).toUtc().toIso8601String(),
    'lastFixAt': (avail == Avail.stale ? now.subtract(const Duration(hours: 1)) : now).toUtc().toIso8601String(),
  };

  Map<String, dynamic> meJson() {
    final now = DateTime.now();
    final long = world.long;
    return {
      'id': _riderId,
      'name': long ? longRider : 'Ravi Kumar',
      'phone': '+919876543210',
      'avatarUrl': null,
      'riderCode': long ? 'DR-004212345' : 'DR-0042',
      'availability': availability(now),
      'phase': switch (avail) {
        Avail.offline => 'offline',
        Avail.onBreak || Avail.untilResumed => 'break',
        Avail.stale => 'stale',
        Avail.online => 'online',
      },
      'activeDeliveryId': activeDelivery ? _activeDeliveryId : null,
      'features': {'driver.history': true, 'driver.earnings': salary},
      'legal': {'privacyUrl': 'https://example.com/privacy', 'termsUrl': 'https://example.com/terms'},
      'profile': {'verification': 'rejected', 'needsAttention': true, 'documentsComplete': false},
    };
  }

  Future<RiderMe> answerMe() async {
    _meCalls++;
    if (meDropsLater && _meCalls > 1) throw ApiException(503, 'server_error');
    return switch (me) {
      MeAnswer.rider => RiderMe.fromJson(meJson()),
      MeAnswer.loading => Completer<RiderMe>().future,
      MeAnswer.failing => throw ApiException(500, 'server_error'),
      MeAnswer.notRider => throw ApiException(403, 'not_rider'),
      MeAnswer.needsUpdate => throw ApiException(404, 'not_configured'),
      MeAnswer.suspended => throw RiderBlockedException(_riderId, ApiException(403, 'account_suspended', body: {'reason': longReason})),
      MeAnswer.rejected => throw RiderBlockedException(_riderId, ApiException(403, 'account_rejected', body: {'reason': longReason})),
    };
  }

  Future<http.Response> handle(http.Request req) async {
    http.Response json(int status, Object body) =>
        http.Response(jsonEncode(body), status, headers: {'content-type': 'application/json'});
    switch (req.url.path) {
      case '/api/rider/status':
        final action = (jsonDecode(req.body) as Map)['action'];
        if (action == 'offline') avail = Avail.offline;
        if (action == 'online' || action == 'resume') avail = Avail.online;
        if (action == 'break') avail = Avail.untilResumed;
        return json(200, {'availability': availability(DateTime.now()), 'phase': 'online'});
      case '/api/rider/signout':
        return json(200, {'ok': true});
      case '/api/app-version':
        return json(200, {'updateAvailable': false, 'forceUpdate': false, 'apkUrl': '', 'releaseNotes': ''});
      case '/api/auth/otp/request':
        return json(otpAnswer.$1, otpAnswer.$2);
      case '/auth/v1/logout':
        return http.Response('', 204);
      default:
        return json(404, {'error': 'not_found'});
    }
  }
}

String _sessionJson(String userId) {
  final exp = DateTime.now().add(const Duration(hours: 1)).millisecondsSinceEpoch ~/ 1000;
  String b64(Object o) => base64Url.encode(utf8.encode(jsonEncode(o))).replaceAll('=', '');
  final jwt = '${b64({'alg': 'HS256'})}.${b64({'sub': userId, 'exp': exp})}.sig';
  return jsonEncode({
    'access_token': jwt,
    'token_type': 'bearer',
    'expires_in': 3600,
    'expires_at': exp,
    'refresh_token': 'refresh',
    'user': {
      'id': userId,
      'aud': 'authenticated',
      'app_metadata': <String, dynamic>{},
      'user_metadata': <String, dynamic>{},
      'created_at': '2026-01-01T00:00:00Z',
    },
  });
}

class _QuietRing extends RingChannel {
  @override
  Future<bool> start(String ringId, {required String title, required String body, int timeoutSec = 180, bool held = true}) async =>
      true;

  @override
  Future<void> stop(String ringId) async {}
}

/// Refuses the change: the sheet stays open with its longest state.
class _WalletRefused implements WalletChangeRepository {
  @override
  Future<WalletChangeResult> add(String orderId, {required int received, required String code, required String actionId}) async =>
      const WalletChangeResult.refused("That code is not right. Ask the customer to read it again from their order screen.");
}

class ScaleApp {
  ScaleApp(this.tester, this.container, this.setup, this.label, this.errors, this.onLook);

  final WidgetTester tester;
  final ProviderContainer container;
  final ScaleSetup setup;
  final String label;
  final List<FlutterErrorDetails> errors;

  /// Called with each thing [check] looks at, before each scroll step.
  final LookAt? onLook;

  void go(String path, {Object? extra}) => container.read(routerProvider).go(path, extra: extra);

  String get location => container.read(routerProvider).state.matchedLocation;

  static final _popup = find.byWidgetPredicate((w) => w is BottomSheet || w is Dialog || w is AlertDialog);

  /// Taps [f] and checks that a sheet or dialog opened.
  Future<void> open(Finder f, {required String step}) async {
    await tap(f, step: step);
    expect(_popup, findsWidgets, reason: '$label: $step did not open');
  }

  Future<void> push(String path, {Object? extra}) async {
    unawaited(container.read(routerProvider).push(path, extra: extra));
    await settle();
  }

  Future<void> settle({int rounds = 8}) => _settle(tester, rounds: rounds);

  /// Taps [f] (scrolled into view first) and lets a sheet or page slide in.
  /// Brings [f] into the tree: every scrollable back to the top, then down a
  /// step at a time until it is built (lists build their rows lazily).
  Future<void> reveal(Finder f) async {
    if (f.evaluate().isNotEmpty) return;
    List<ScrollPosition> positions() => [
      for (final s in tester.stateList<ScrollableState>(find.byType(Scrollable)))
        if (s.position.hasContentDimensions && s.position.hasPixels) s.position,
    ];
    for (final p in positions()) {
      p.jumpTo(p.minScrollExtent);
    }
    await tester.pump();
    for (var round = 0; round < 40 && f.evaluate().isEmpty; round++) {
      var moved = false;
      for (final p in positions()) {
        if (p.pixels < p.maxScrollExtent - 1) {
          p.jumpTo(math.min(p.pixels + p.viewportDimension * 0.5, p.maxScrollExtent));
          moved = true;
        }
      }
      if (!moved) break;
      await tester.pump();
    }
  }

  Future<void> tap(Finder f, {String? step}) async {
    await reveal(f);
    if (f.evaluate().isEmpty) {
      final shown = tester.widgetList<Text>(find.byType(Text)).map((t) => t.data ?? t.textSpan?.toPlainText()).take(60);
      fail('$label: nothing to tap for ${step ?? f}. On screen: ${shown.join(' | ')}');
    }
    final one = f.first;
    await tester.ensureVisible(one);
    await tester.pump();
    await tester.tap(one, warnIfMissed: false);
    await settle();
    await tester.pump(const Duration(milliseconds: 400));
    await settle(rounds: 3);
    await check(step ?? 'after tapping $f');
  }

  Future<void> enter(Finder f, String text) async {
    await reveal(f);
    await tester.ensureVisible(f.first);
    await tester.enterText(f.first, text);
    await settle(rounds: 3);
  }

  /// The phone's keyboard, taking 280 px of the screen.
  Future<void> keyboard(bool up) async {
    tester.view.viewInsets = up ? FakeViewPadding(bottom: 280 * tester.view.devicePixelRatio) : FakeViewPadding.zero;
    await settle(rounds: 3);
  }

  /// Closes the sheet or dialog on top (never a page).
  Future<void> close() async {
    final popup = find.byWidgetPredicate((w) => w is BottomSheet || w is Dialog || w is AlertDialog);
    expect(popup, findsWidgets, reason: '$label: no sheet or dialog to close');
    Navigator.of(tester.element(popup.last)).pop();
    await settle();
    await tester.pump(const Duration(milliseconds: 400));
    await settle(rounds: 2);
  }

  /// Scrolls every scrollable on screen to its end, a step at a time, then
  /// fails on anything that went wrong on the way.
  Future<void> check(String step) async {
    await onLook?.call(step, 0);
    for (var round = 0; round < 40; round++) {
      var moved = false;
      // Pictures: with a sheet open, only the sheet scrolls.
      final popups = onLook == null ? const <Element>[] : _popup.evaluate();
      final scrollables = popups.isEmpty
          ? find.byType(Scrollable)
          : find.descendant(of: find.byElementPredicate((e) => e == popups.last), matching: find.byType(Scrollable));
      for (final s in tester.stateList<ScrollableState>(scrollables).toList()) {
        final p = s.position;
        if (!p.hasContentDimensions || !p.hasPixels) continue;
        if (p.pixels < p.maxScrollExtent - 1) {
          p.jumpTo(math.min(p.pixels + p.viewportDimension * (onLook == null ? 0.6 : 0.85), p.maxScrollExtent));
          moved = true;
        }
      }
      if (!moved) break;
      await tester.pump();
      await settle(rounds: 1);
      await onLook?.call(step, round + 1);
    }
    _expectClean(errors, '$label · $step');
  }
}

void _expectClean(List<FlutterErrorDetails> errors, String where) {
  if (errors.isEmpty) return;
  final text = errors.map((e) {
    final lines = e.toString().split('\n');
    // Where in the app it happened: the widget the framework blames, else the
    // first frames of the app's own code.
    final culprit = lines.where((l) => l.contains('rider/lib/')).take(2);
    return '${e.exceptionAsString().split('\n').first}\n  at ${culprit.map((l) => l.trim()).join('\n  ')}';
  }).toSet().join('\n');
  errors.clear();
  fail('$where:\n$text');
}

/// Lets futures and route changes finish. Not pumpAndSettle: a countdown or
/// a spinner on screen never settles.
Future<void> _settle(WidgetTester tester, {int rounds = 8}) async {
  for (var i = 0; i < rounds; i++) {
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 5)));
    await tester.pump(const Duration(milliseconds: 50));
  }
}

Future<ScaleApp> _pump(
  WidgetTester tester,
  ScaleSetup s,
  Brightness brightness,
  String label,
  List<FlutterErrorDetails> errors, {
  required Size surface,
  required double textScale,
  LookAt? onLook,
}) async {
  tester.view.physicalSize = surface * 3;
  tester.view.devicePixelRatio = 3;
  addTearDown(tester.view.reset);

  final supabase = SupabaseClient(
    'http://localhost:1',
    'test-key',
    httpClient: MockClient(s.handle),
    authOptions: const AuthClientOptions(autoRefreshToken: false),
  );
  addTearDown(() => unawaited(supabase.dispose()));
  if (s.signedIn) await supabase.auth.recoverSession(_sessionJson(_riderId));
  GeolocatorPlatform.instance = FakeGeolocator();
  SharedPreferences.setMockInitialValues({locationDisclosureKey: true, ...s.prefs});
  final api = ApiClient(supabase.auth, client: MockClient(s.handle));
  final w = s.world;
  final container = ProviderContainer(
    overrides: [
      prefsProvider.overrideWithValue(await SharedPreferences.getInstance()),
      supabaseProvider.overrideWithValue(supabase),
      apiProvider.overrideWithValue(api),
      locationHeartbeatProvider.overrideWithValue(null),
      meProvider.overrideWith((ref) {
        ref.watch(userIdProvider);
        return s.answerMe();
      }),
      updateProvider.overrideWith((_) async => s.update),
      jobsRepoProvider.overrideWithValue(ScaleJobs(w)),
      walletChangeRepoProvider.overrideWithValue(_WalletRefused()),
      insightsRepoProvider.overrideWithValue(ScaleInsights(w)),
      earningsRepoProvider.overrideWithValue(ScaleEarnings(w)),
      cashRepoProvider.overrideWithValue(ScaleCash(w)),
      profileRepoProvider.overrideWithValue(ScaleProfile(w)),
      supportRepoProvider.overrideWithValue(ScaleSupport(w)),
      notificationsRepoProvider.overrideWithValue(ScaleNotifications(w)),
      safetyRepoProvider.overrideWithValue(ScaleSafety(w)),
      ringChannelProvider.overrideWithValue(_QuietRing()),
      mapTilesEnabledProvider.overrideWithValue(false),
      routingClientProvider.overrideWithValue(
        RoutingClient(client: MockClient((_) async => http.Response('down', 503))),
      ),
      urlOpenerProvider.overrideWithValue((_) async => false),
      photoTakerProvider.overrideWithValue(() async => null),
      galleryPickerProvider.overrideWithValue((_) async => const []),
      receiptPickerProvider.overrideWithValue(({required camera}) async => null),
      documentChooserProvider.overrideWithValue((_) async => null),
      avatarChooserProvider.overrideWithValue(({required camera}) async => null),
      currentPositionProvider.overrideWithValue(() async => null),
    ],
  );
  await tester.pumpWidget(
    // The outermost boundary: a picture of it has the sheets and dialogs too.
    RepaintBoundary(
      child: UncontrolledProviderScope(
        container: container,
        child: Consumer(
          builder: (context, ref, _) => MaterialApp.router(
            debugShowCheckedModeBanner: false,
            theme: buildTheme(brightness, ref.watch(festivalProvider)?.palette(brightness)),
            routerConfig: ref.watch(routerProvider),
            builder: (context, child) => MediaQuery(
              data: MediaQuery.of(context).copyWith(textScaler: TextScaler.linear(textScale)),
              child: UpdateGate(navigatorKey: rootNavigatorKey, child: child!),
            ),
          ),
        ),
      ),
    ),
  );
  await _settle(tester);
  return ScaleApp(tester, container, s, label, errors, onLook);
}

// ---------------------------------------------------------------------------
// The cases
// ---------------------------------------------------------------------------

typedef ScaleAct = Future<void> Function(ScaleApp app);

class ScaleCase {
  const ScaleCase(this.name, {this.path, this.extra, this.setup, this.act, this.at, this.shows});

  final String name;

  /// Where to go once the app is up; null stays where the router put it.
  final String? path;
  final Object? Function()? extra;
  final void Function(ScaleSetup s)? setup;
  final ScaleAct? act;

  /// The route the case must be on (default: [path] without its query).
  final String? at;

  /// Something that must be on screen at the first look.
  final Finder Function()? shows;
}

/// Pumps the app for [c] and checks it, then each step of [c.act].
Future<void> runScaleCase(
  WidgetTester tester,
  ScaleCase c,
  Brightness brightness, {
  Size surface = const Size(360, 720),
  double textScale = 1.3,
  bool long = true,
  bool salary = true,

  /// Also the taps after the first look ([ScaleCase.act]).
  bool act = true,
  LookAt? onLook,
}) async {
  final label = '${c.name} (${brightness.name})';
  final errors = <FlutterErrorDetails>[];
  final previous = FlutterError.onError;
  FlutterError.onError = errors.add;
  ScaleApp? app;
  try {
    final s = ScaleSetup();
    s.world.long = long;
    s.salary = salary;
    c.setup?.call(s);
    app = await _pump(tester, s, brightness, label, errors, surface: surface, textScale: textScale, onLook: onLook);
    if (c.path != null) {
      app.go(c.path!, extra: c.extra?.call());
      await app.settle();
    }
    await app.check('first look');
    final at = c.at ?? Uri.parse(c.path!).path;
    expect(app.location, at, reason: '$label: on the wrong page');
    if (c.shows != null) {
      await app.reveal(c.shows!());
      expect(c.shows!(), findsWidgets, reason: '$label: ${c.shows!()} is not on screen');
    }
    if (act) await c.act?.call(app);
    // Tear the tree down inside the check: timers and listeners end here.
    await tester.pumpWidget(const SizedBox());
    await _settle(tester, rounds: 2);
    _expectClean(errors, '$label · teardown');
  } finally {
    FlutterError.onError = previous;
    // Before the test ends, not in a tear-down: a retry timer (an SOS waiting
    // to send) must be gone by the time the binding checks for timers.
    await tester.pumpWidget(const SizedBox());
    app?.container.dispose();
  }
}

/// A festival as `/api/festival` sends it, running now.
Map<String, dynamic> testFestival({String title = 'Happy Holi'}) {
  String at(int days) => DateTime.now().add(Duration(days: days)).toUtc().toIso8601String();
  return {
    'id': 'holi',
    'name': 'Holi',
    'startsAt': at(-1),
    'endsAt': at(2),
    'greeting': {'title': title, 'subtitle': 'Ride safe today'},
    'motion': 'colours',
    'motif': 'flower',
    'intensity': 'soft',
    'light': {
      'accent': '#C2185B', 'accentSoft': '#FCE4EC', 'accentInk': '#9C1148', 'onAccent': '#FFFFFF',
      'bannerFrom': '#8E24AA', 'bannerTo': '#C2185B', 'onBanner': '#FFFFFF',
    },
    'dark': {
      'accent': '#F48FB1', 'accentSoft': '#3A1626', 'accentInk': '#F8BBD0', 'onAccent': '#2A0A18',
      'bannerFrom': '#5E1A73', 'bannerTo': '#8E1547', 'onBanner': '#FFFFFF',
    },
  };
}

Finder _key(String k) => find.byKey(Key(k));

void _empty(ScaleSetup s) => s.world.empty = true;
void _failing(ScaleSetup s) => s.world.fail = true;
void _short(ScaleSetup s) => s.world.long = false;

/// A main screen as it is, empty, and failing.
List<ScaleCase> _threeWays(String name, String path, {ScaleAct? act}) => [
  ScaleCase(name, path: path, act: act),
  ScaleCase('$name, empty', path: path, setup: _empty),
  ScaleCase('$name, failing', path: path, setup: _failing, shows: () => find.textContaining("Couldn't load")),
];

final scaleCases = <ScaleCase>[
  // ---- The gate, before the shell ----
  ScaleCase(
    'login: phone',
    at: '/login',
    setup: (s) => s.signedIn = false,
    act: (app) async {
      await app.enter(_key('phone-field'), '9876543210');
      await app.tap(find.byType(FilledButton), step: 'code step');
    },
  ),
  ScaleCase(
    'login: phone, refused',
    at: '/login',
    setup: (s) {
      s.signedIn = false;
      s.otpAnswer = (503, {'error': 'sms_unavailable'});
    },
    act: (app) async {
      await app.enter(_key('phone-field'), '9876543210');
      await app.tap(find.byType(FilledButton), step: 'refused');
    },
  ),
  ScaleCase(
    'login: phone, daily limit',
    at: '/login',
    setup: (s) {
      s.signedIn = false;
      s.otpAnswer = (429, {'error': 'daily_limit', 'retryAfter': 50000});
    },
    act: (app) async {
      await app.enter(_key('phone-field'), '9876543210');
      await app.tap(find.byType(FilledButton), step: 'limit');
    },
  ),
  ScaleCase(
    'login: email',
    at: '/login',
    setup: (s) => s.signedIn = false,
    act: (app) => app.tap(_key('tab-email'), step: 'email tab'),
  ),
  ScaleCase('gate: loading', at: '/gate', setup: (s) => s.me = MeAnswer.loading),
  ScaleCase('gate: failing', at: '/gate', setup: (s) => s.me = MeAnswer.failing),
  ScaleCase('not a rider', at: '/not-rider', setup: (s) => s.me = MeAnswer.notRider),
  ScaleCase('server needs an update', at: '/needs-update', setup: (s) => s.me = MeAnswer.needsUpdate),
  ScaleCase(
    'update required',
    at: '/update-required',
    shows: () => find.byType(UpdatePanel),
    setup: (s) => s.update = (
      updateAvailable: true,
      forceUpdate: true,
      apkUrl: 'https://example.com/rider.apk',
      notes: 'Faster offers, a clearer delivery screen and fixes for older phones. ' * 6,
    ),
  ),
  ScaleCase(
    'update sheet',
    at: '/home',
    shows: () => find.byType(BottomSheet),
    setup: (s) => s.update = (
      updateAvailable: true,
      forceUpdate: false,
      apkUrl: 'https://example.com/rider.apk',
      notes: 'Faster offers, a clearer delivery screen and fixes for older phones. ' * 6,
    ),
  ),
  ScaleCase('location disclosure', path: '/location-disclosure'),
  ScaleCase('location disclosure, read again', path: '/location-disclosure?read=1'),

  // ---- Home ----
  ScaleCase('home: online', path: '/home'),
  ScaleCase('home: offline', path: '/home', setup: (s) => s.avail = Avail.offline),
  ScaleCase('home: on a break', path: '/home', setup: (s) => s.avail = Avail.onBreak),
  ScaleCase('home: waiting for location', path: '/home', setup: (s) => s.avail = Avail.stale),
  ScaleCase(
    'home: location off',
    path: '/home',
    act: (app) async {
      for (final gate in [LocationGate.serviceOff, LocationGate.needsDisclosure, LocationGate.deniedForever]) {
        app.container.read(locationGateProvider.notifier).set(gate);
        await app.settle();
        await app.check('location notice ${gate.name}');
      }
    },
  ),
  ScaleCase(
    'home: lost connection',
    path: '/home',
    setup: (s) => s.meDropsLater = true,
    act: (app) async {
      app.container.invalidate(meProvider);
      await app.settle();
      await app.check('offline banner');
    },
  ),
  ScaleCase(
    'home: an old SOS alert',
    path: '/home',
    setup: (s) => s.prefs = {
      SosQueue.key: jsonEncode([
        {
          'id': 'f0000000-0000-4000-8000-000000000001',
          'uid': _riderId,
          'lat': null,
          'lng': null,
          'positionAt': null,
          'orderId': null,
          'queuedAt': DateTime.now().subtract(const Duration(hours: 3)).toUtc().toIso8601String(),
          'approved': false,
        },
      ]),
    },
    act: (app) async {
      await app.open(find.text('Review'), step: 'SOS sheet with the old alert');
    },
  ),
  ScaleCase('home: new rider', path: '/home', setup: _empty),
  ScaleCase('home: figures failing', path: '/home', setup: _failing),
  ScaleCase('home: short words', path: '/home', setup: _short),

  // ---- Jobs ----
  ScaleCase(
    'jobs: offers',
    path: '/jobs',
    act: (app) async {
      await app.tap(find.text('Accept'), step: 'refused accept');
      await app.open(find.text('Reject'), step: 'reject sheet');
      await app.tap(find.text('Other'), step: 'reject: other');
    },
  ),
  ScaleCase('jobs: offers, short words', path: '/jobs', setup: _short),
  ScaleCase('jobs: offline', path: '/jobs', setup: (s) => s.avail = Avail.offline),
  ScaleCase('jobs: on a break', path: '/jobs', setup: (s) => s.avail = Avail.onBreak),
  ScaleCase('jobs: no orders', path: '/jobs', setup: _empty),
  ScaleCase('jobs: failing', path: '/jobs', setup: _failing),
  for (final scenario in ['accepted', 'picked_up', 'on_the_way', 'delivered', 'failed', 'cancelled'])
    ScaleCase(
      'delivery: $scenario',
      path: '/jobs',
      shows: () => _key('active-delivery'),
      setup: (s) {
        s.world.board = scenario;
        s.activeDelivery = true;
      },
      act: (app) async {
        if (find.byKey(const Key('report-problem')).evaluate().isNotEmpty) {
          await app.open(_key('report-problem'), step: 'problem menu');
          await app.open(find.byType(ListTile).first, step: 'problem form');
          await app.tap(find.byType(ChoiceChip).first, step: 'reason picked');
          await app.tap(_key('issue-send'), step: 'refused');
          await app.close();
        }
        if (find.byKey(const Key('timeline-button')).evaluate().isNotEmpty) {
          await app.open(_key('timeline-button'), step: 'timeline');
          await app.close();
        }
      },
    ),
  ScaleCase(
    'delivery: at the shop',
    path: '/jobs',
    shows: () => _key('active-delivery'),
    setup: (s) {
      s.world.board = 'arrived_pickup';
      s.activeDelivery = true;
    },
    act: (app) async {
      await app.open(_key('report-problem'), step: 'shop problem menu');
      await app.open(_key('issue-go_offline'), step: 'hand back form');
      await app.close();
      await app.open(_key('sos-button'), step: 'SOS sheet');
      await app.tap(_key('alert-deligro'), step: 'SOS sent');
      await app.close();
      await app.tap(_key('primary-action'), step: 'Picked up');
      await app.check('picked up');
    },
  ),
  ScaleCase(
    'delivery: at the customer',
    path: '/jobs',
    shows: () => _key('active-delivery'),
    setup: (s) {
      s.world.board = 'exceptions';
      s.activeDelivery = true;
    },
    act: (app) async {
      await app.open(_key('cant-deliver'), step: "can't deliver menu");
      await app.open(_key('issue-wrong_address'), step: 'wrong address form');
      await app.close();
      await app.open(_key('timeline-button'), step: 'timeline');
    },
  ),

  ScaleCase(
    'delivery: requests approved, at the shop',
    path: '/jobs',
    shows: () => _key('active-delivery'),
    setup: (s) {
      s.world.board = 'arrived_pickup';
      s.world.approvals = true;
      s.activeDelivery = true;
    },
  ),
  ScaleCase(
    'delivery: requests approved, no photo needed',
    path: '/jobs',
    shows: () => _key('active-delivery'),
    setup: (s) {
      s.world.board = 'arrived_drop';
      s.world.approvals = true;
      s.activeDelivery = true;
    },
    act: (app) async {
      await app.tap(_key('primary-action'), step: 'Delivered');
      await app.check('delivered');
    },
  ),
  ScaleCase(
    'delivery: signal lost',
    path: '/jobs',
    shows: () => _key('active-delivery'),
    setup: (s) {
      s.world.board = 'on_the_way';
      s.activeDelivery = true;
    },
    act: (app) async {
      app.setup.world.fail = true;
      await app.container.read(boardProvider.notifier).refresh();
      await app.settle();
      await app.check('details may be out of date');
    },
  ),
  ScaleCase(
    'jobs: signal lost',
    path: '/jobs',
    act: (app) async {
      app.setup.world.fail = true;
      await app.container.read(boardProvider.notifier).refresh();
      await app.settle();
      await app.check('showing your last orders');
    },
  ),

  // ---- Earnings ----
  ..._threeWays('earnings', '/earnings'),
  ..._threeWays('earnings: records', '/earnings/records'),
  ScaleCase('earnings: a record', path: '/earnings/record', extra: () => longRecord(DateTime.now())),
  ScaleCase('earnings: a reversal', path: '/earnings/record', extra: () => longRecord(DateTime.now(), kind: 'adjustment')),
  ..._threeWays('earnings: payouts', '/earnings/payouts'),
  ..._threeWays('earnings: statement', '/earnings/statement'),

  // ---- History ----
  ..._threeWays('history', '/history'),
  ScaleCase('history: not delivered, short words', path: '/history?range=week&outcome=not_delivered', setup: _short),
  ScaleCase('history: a delivery', path: '/history/order/f3000000-0000-4000-8000-000000000000'),
  ScaleCase(
    'history: the proof photo',
    path: '/history/order/f3000000-0000-4000-8000-000000000000',
    act: (app) => app.open(_key('proof-photo'), step: 'proof photo viewer'),
  ),
  ScaleCase('history: a failed delivery', path: '/history/order/f3000000-0000-4000-8000-000000000001'),
  ScaleCase('history: a reassigned delivery', path: '/history/order/f3000000-0000-4000-8000-000000000003'),
  ScaleCase('history: a delivery, failing', path: '/history/order/f3000000-0000-4000-8000-000000000000', setup: _failing),

  // ---- More ----
  ScaleCase('more', path: '/more'),
  ScaleCase(
    'settings',
    path: '/more/settings',
    setup: (s) => s.activeDelivery = true,
    act: (app) async {
      await app.open(_key('row-signout'), step: 'sign out dialog while carrying an order');
      await app.close();
    },
  ),
  ScaleCase('privacy', path: '/more/privacy'),
  ..._threeWays('performance', '/more/performance'),

  // ---- Cash ----
  ScaleCase(
    'cash',
    path: '/more/cash',
    act: (app) async {
      await app.open(_key('deposit-cash'), step: 'deposit sheet');
      await app.tap(find.text('UPI'), step: 'deposit by UPI');
      await app.enter(_key('deposit-amount'), '99999999');
      await app.tap(_key('deposit-send'), step: 'deposit refused');
      await app.close();
      await app.open(_key('withdraw-long-dep'), step: 'withdraw dialog');
      await app.close();
      await app.open(find.text('Report a problem'), step: 'dispute sheet');
      await app.enter(_key('dispute-message'), longTicket);
      await app.tap(_key('dispute-send'), step: 'dispute refused');
    },
  ),
  ScaleCase('cash, empty', path: '/more/cash', setup: _empty),
  ScaleCase('cash, failing', path: '/more/cash', setup: _failing),
  ScaleCase('cash, short words', path: '/more/cash', setup: _short),
  ..._threeWays('cash: collections', '/more/cash/collections'),

  // ---- Help ----
  ..._threeWays('help', '/more/help'),
  ScaleCase(
    'help: new ticket',
    path: '/more/help/new',
    act: (app) async {
      await app.tap(find.text('Accident or emergency'), step: 'emergency picked');
      await app.open(_key('add-photo'), step: 'photo source sheet');
      await app.close();
      await app.enter(_key('ticket-message'), longTicket);
      await app.tap(_key('send-ticket'), step: 'ticket refused');
    },
  ),
  ScaleCase('help: new ticket, failing', path: '/more/help/new', setup: _failing),
  ScaleCase(
    'help: new ticket for an order',
    path: '/more/help/new',
    extra: () => 'f1000000-0000-4000-8000-000000000009',
    shows: () => find.textContaining('#FX662012345'),
  ),
  ScaleCase(
    'help: a ticket',
    path: '/more/help/tickets/f7000000-0000-4000-8000-000001234567',
    act: (app) async {
      await app.open(find.byType(SignedPhoto).first, step: 'ticket photo viewer');
      await app.close();
      await app.enter(_key('reply-field'), longTicket);
      await app.tap(_key('send-reply'), step: 'reply refused');
    },
  ),
  ScaleCase('help: a ticket, failing', path: '/more/help/tickets/f7000000-0000-4000-8000-000001234567', setup: _failing),

  // ---- Profile ----
  ScaleCase(
    'profile',
    path: '/more/profile',
    act: (app) async {
      await app.open(_key('edit-phone'), step: 'phone sheet');
      await app.enter(_key('field-phone'), '9876500000');
      await app.tap(_key('sheet-submit'), step: 'phone code step');
      expect(_key('field-code'), findsOneWidget, reason: 'the code step is showing');
      await app.close();
      await app.open(_key('edit-address'), step: 'address sheet');
      await app.tap(_key('sheet-submit'), step: 'address refused');
      await app.close();
      await app.open(_key('edit-emergency'), step: 'emergency contact sheet');
      await app.tap(_key('sheet-submit'), step: 'emergency contact refused');
      await app.close();
      await app.open(_key('edit-vehicle'), step: 'vehicle sheet');
      await app.close();
      await app.open(_key('edit-licence'), step: 'licence sheet');
      await app.close();
    },
  ),
  ScaleCase(
    'profile, short words',
    path: '/more/profile',
    setup: _short,
    act: (app) async {
      await app.open(_key('edit-vehicle'), step: 'vehicle sheet (short)');
      await app.close();
    },
  ),
  ScaleCase(
    'profile: new rider',
    path: '/more/profile',
    setup: _empty,
    act: (app) async {
      await app.open(_key('edit-name'), step: 'name sheet');
      await app.tap(_key('sheet-submit'), step: 'name refused');
      await app.close();
      await app.open(_key('edit-payout'), step: 'payout account sheet');
      await app.tap(_key('sheet-submit'), step: 'payout account checks');
      await app.close();
    },
  ),
  ScaleCase(
    'profile: photo source sheet',
    path: '/more/profile',
    act: (app) => app.open(_key('avatar-edit'), step: 'avatar source sheet'),
  ),
  ScaleCase('profile, failing', path: '/more/profile', setup: _failing),
  ..._threeWays('documents', '/more/profile/documents'),
  ScaleCase(
    'documents: upload a licence',
    path: '/more/profile/documents/upload/driving_licence',
    act: (app) => app.tap(_key('upload-submit'), step: 'nothing picked'),
  ),
  ScaleCase('documents: upload a photo', path: '/more/profile/documents/upload/photo'),
  ScaleCase('documents: unknown type', path: '/more/profile/documents/upload/passport'),
  ScaleCase(
    'documents: view one',
    path: '/more/profile/documents/view/doc-photo',
    extra: () => 'Driving licence (back side, with address)',
  ),

  // ---- Notifications ----
  ..._threeWays('notifications', '/notifications'),

  // ---- Safety ----
  ScaleCase(
    'safety',
    path: '/safety',
    setup: (s) => s.world.sosOffline = true,
    act: (app) => app.tap(_key('alert-deligro'), step: 'alert waiting to send'),
  ),
  ScaleCase('safety: no emergency contact', path: '/safety', setup: (s) => s.world.noContact = true),
  ScaleCase(
    'safety: report',
    path: '/safety/report',
    act: (app) async {
      await app.enter(find.byType(TextField), longTicket);
      await app.tap(find.text('Send report'), step: 'report sent');
    },
  ),
  ScaleCase(
    'safety: report, refused',
    path: '/safety/report',
    setup: (s) => s.world.sosOffline = true,
    act: (app) => app.tap(find.text('Send report'), step: 'report not sent'),
  ),

  // ---- Wallet change, blocked riders, the keyboard ----
  ScaleCase(
    'delivery: wallet change',
    path: '/jobs',
    shows: () => _key('active-delivery'),
    setup: (s) {
      s.world.board = 'arrived_drop';
      s.world.walletChange = true;
      s.activeDelivery = true;
    },
    act: (app) async {
      await app.open(_key('wallet-change'), step: 'wallet change sheet');
      await app.keyboard(true);
      await app.check('wallet change sheet, keyboard');
      await app.enter(_key('wallet-received'), '500');
      await app.enter(_key('wallet-code'), '123456');
      await app.tap(_key('wallet-add'), step: 'wallet change refused, keyboard');
      await app.keyboard(false);
      await app.check('wallet change refused');
      await app.close();
    },
  ),
  ScaleCase('blocked: suspended', at: '/blocked', setup: (s) => s.me = MeAnswer.suspended),
  ScaleCase('blocked: rejected', at: '/blocked', setup: (s) => s.me = MeAnswer.rejected),
  ScaleCase(
    'cash: sheets with the keyboard',
    path: '/more/cash',
    setup: _short,
    act: (app) async {
      await app.open(_key('deposit-cash'), step: 'deposit sheet');
      await app.keyboard(true);
      await app.check('deposit sheet, keyboard');
      await app.keyboard(false);
      await app.close();
      await app.open(find.text('Report a problem'), step: 'dispute sheet');
      await app.keyboard(true);
      await app.check('dispute sheet, keyboard');
      await app.keyboard(false);
      await app.close();
    },
  ),
  ScaleCase(
    'home: festival',
    path: '/home',
    shows: () => _key('festival-greeting'),
    setup: (s) {
      s.world.empty = true;
      s.prefs = {festivalCacheKey: jsonEncode(testFestival())};
    },
  ),
  ScaleCase('jobs: festival', path: '/jobs', setup: (s) => s.prefs = {festivalCacheKey: jsonEncode(testFestival())}),
];
