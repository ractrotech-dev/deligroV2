// Location disclosure and the foreground location service. No network, no
// phone: the geolocator is a fake platform (test/support/fake_geolocator.dart)
// and the website's API is a fake RiderRepository.

import 'dart:async';
import 'dart:io';

import 'package:deligro_rider/core/action_queue.dart';
import 'package:deligro_rider/core/api.dart';
import 'package:deligro_rider/core/active_cache.dart';
import 'package:deligro_rider/core/location_service.dart';
import 'package:deligro_rider/data/fixtures/fixture_backend.dart';
import 'package:deligro_rider/models/jobs.dart';
import 'package:deligro_rider/state/clock.dart';
import 'package:deligro_rider/data/jobs_repository.dart';
import 'package:deligro_rider/data/rider_repository.dart';
import 'package:deligro_rider/features/home/availability_card.dart';
import 'package:deligro_rider/features/onboarding/location_disclosure_screen.dart';
import 'package:deligro_rider/features/settings/settings_screen.dart';
import 'package:deligro_rider/models/rider_me.dart';
import 'package:deligro_rider/state/prefs.dart';
import 'package:deligro_rider/state/providers.dart';
import 'package:deligro_rider/theme/app_theme.dart';
import 'package:deligro_privacy/deligro_privacy.dart' show riderPrivacy;
import 'package:flutter/material.dart';
import 'package:flutter/services.dart' show PlatformException;
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:geolocator/geolocator.dart';
import 'package:go_router/go_router.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'support/fake_geolocator.dart';

const _prefKey = 'loc_disclosure_v3';

class _Clock {
  DateTime now = DateTime(2026, 10, 21, 9);
  DateTime call() => now;
  void advance(Duration d) => now = now.add(d);
}

typedef _Answer = ({bool online, bool active});

class _Knobs {
  _Answer answer = (online: true, active: false);
  Object? failWith;
  int offlineSignals = 0;

  /// When set, posts wait for it (a slow connection).
  Completer<void>? hold;
  final gates = <LocationGate?>[];
}

/// A service on a fake clock whose posts are recorded.
class _Rig {
  _Rig._(this.prefs, this.geo, this.service, this.clock, this.posts, this._k);

  final SharedPreferences prefs;
  final FakeGeolocator geo;
  final LocationService service;
  final _Clock clock;
  final List<(double, double)> posts;
  final _Knobs _k;

  int get offlineSignals => _k.offlineSignals;
  List<LocationGate?> get gates => _k.gates;
  set hold(Completer<void>? c) => _k.hold = c;
  set answer(_Answer a) => _k.answer = a;
  set failWith(Object? e) => _k.failWith = e;

  static Future<_Rig> make({
    bool accepted = true,
    LocationPermission permission = LocationPermission.whileInUse,
    bool serviceEnabled = true,
    Duration? heartbeatEvery,
  }) async {
    SharedPreferences.setMockInitialValues({if (accepted) _prefKey: true});
    final prefs = await SharedPreferences.getInstance();
    final geo = FakeGeolocator(
      permission: permission,
      serviceEnabled: serviceEnabled,
    );
    GeolocatorPlatform.instance = geo;
    final clock = _Clock();
    final posts = <(double, double)>[];
    final knobs = _Knobs();
    final service = LocationService(
      prefs: prefs,
      post: (lat, lng) async {
        posts.add((lat, lng));
        final wait = knobs.hold;
        if (wait != null) await wait.future;
        final e = knobs.failWith;
        if (e != null) throw e;
        return knobs.answer;
      },
      onServerOffline: () => knobs.offlineSignals++,
      onGate: knobs.gates.add,
      now: clock.call,
      heartbeatEvery: heartbeatEvery,
    );
    addTearDown(service.stop);
    return _Rig._(prefs, geo, service, clock, posts, knobs);
  }

  /// A reading arrives from the phone.
  Future<void> reading(double lat, double lng) async {
    geo.emit(fix(lat, lng));
    await pumpEventQueue();
  }
}

void main() {
  setUpAll(() {
    GoogleFonts.config.allowRuntimeFetching = false;
  });

  group('check()', () {
    test('needsDisclosure until the disclosure is accepted', () async {
      final r = await _Rig.make(accepted: false);
      expect(await r.service.check(), LocationGate.needsDisclosure);
      await r.service.acceptDisclosure();
      expect(r.prefs.getBool(_prefKey), isTrue);
      expect(await r.service.check(), LocationGate.ok);
    });

    test('denied: asks once, and stays denied when the rider says no', () async {
      final r = await _Rig.make(permission: LocationPermission.denied);
      expect(await r.service.check(), LocationGate.denied);
      expect(r.geo.permissionRequests, 1);
    });

    test('denied, then the rider allows it: ok', () async {
      final r = await _Rig.make(permission: LocationPermission.denied);
      r.geo.grantsOnRequest = LocationPermission.whileInUse;
      expect(await r.service.check(), LocationGate.ok);
    });

    test('deniedForever: no prompt, send them to settings', () async {
      final r = await _Rig.make(permission: LocationPermission.deniedForever);
      expect(await r.service.check(), LocationGate.deniedForever);
      expect(r.geo.permissionRequests, 0);
    });

    test('permission but the phone location is off: serviceOff', () async {
      final r = await _Rig.make(serviceEnabled: false);
      expect(await r.service.check(), LocationGate.serviceOff);
    });
  });

  group('start()', () {
    test('runs as a foreground service with the Deligro notification', () async {
      final r = await _Rig.make();
      await r.service.start(activeDelivery: false);
      final s = r.geo.lastSettings;
      expect(s, isA<AndroidSettings>());
      s as AndroidSettings;
      expect(s.accuracy, LocationAccuracy.high);
      expect(s.distanceFilter, 0);
      final n = s.foregroundNotificationConfig!;
      expect(n.notificationTitle, 'Deligro Rider is using your location');
      expect(
        n.notificationText,
        "Deligro sees it while you're online. Your customer sees it during a delivery.",
      );
      expect(n.enableWakeLock, isTrue);
      expect(n.setOngoing, isTrue);
      // A white status-bar icon (the launcher icon shows as a grey blob), and
      // one the app really ships: the plugin looks it up by name.
      expect(n.notificationIcon.name, 'ic_stat_ring');
      expect(n.notificationIcon.defType, 'drawable');
      expect(File('android/app/src/main/res/drawable/ic_stat_ring.xml').existsSync(), isTrue);
    });

    test('starting twice opens one stream', () async {
      final r = await _Rig.make();
      await r.service.start(activeDelivery: false);
      await r.service.start(activeDelivery: false);
      expect(r.geo.streamsOpened, 1);
    });

    test('the first fix is posted at once', () async {
      final r = await _Rig.make();
      await r.service.start(activeDelivery: false);
      await r.reading(21.71, 81.53);
      expect(r.posts, [(21.71, 81.53)]);
    });

    test('10 readings over 20 s idle: one post, the next after 30 s', () async {
      final r = await _Rig.make();
      await r.service.start(activeDelivery: false);
      for (var i = 0; i < 10; i++) {
        await r.reading(21.71 + i / 1000, 81.53);
        r.clock.advance(const Duration(seconds: 2));
      }
      expect(r.posts, hasLength(1));
      r.clock.advance(const Duration(seconds: 10)); // 30 s since the first
      await r.reading(21.72, 81.54);
      expect(r.posts, hasLength(2));
      expect(r.posts.last, (21.72, 81.54));
    });

    test('on an active delivery: one per 10 s', () async {
      final r = await _Rig.make();
      await r.service.start(activeDelivery: true);
      for (var i = 0; i < 10; i++) {
        await r.reading(21.71 + i / 1000, 81.53);
        r.clock.advance(const Duration(seconds: 2));
      }
      // Readings at 0, 2, ... 18 s: posts at 0 and 10 s.
      expect(r.posts, hasLength(2));
    });

    test('setActiveDelivery switches the cadence either way', () async {
      final r = await _Rig.make();
      await r.service.start(activeDelivery: false);
      await r.reading(21.71, 81.53);
      r.clock.advance(const Duration(seconds: 10));
      await r.reading(21.71, 81.54);
      expect(r.posts, hasLength(1), reason: '10 s is too soon when idle');

      await r.service.setActiveDelivery(true);
      await r.reading(21.71, 81.55);
      expect(r.posts, hasLength(2), reason: '10 s is enough on a delivery');

      r.clock.advance(const Duration(seconds: 10));
      await r.service.setActiveDelivery(false);
      await r.reading(21.71, 81.56);
      expect(r.posts, hasLength(2), reason: 'back to 30 s');
    });

    test('a silent stream gets a heartbeat reading after 30 s', () async {
      final r = await _Rig.make();
      r.geo.current = fix(21.7, 81.5);
      await r.service.start(activeDelivery: false);
      await r.reading(21.71, 81.53);

      r.clock.advance(const Duration(seconds: 20));
      await r.service.heartbeat();
      expect(r.geo.currentPositionCalls, 0, reason: 'not silent long enough');

      r.clock.advance(const Duration(seconds: 10));
      await r.service.heartbeat();
      expect(r.geo.currentPositionCalls, 1);
      expect(r.posts.last, (21.7, 81.5));
    });

    test('a heartbeat that cannot read the phone is not an error', () async {
      final r = await _Rig.make();
      await r.service.start(activeDelivery: false);
      r.clock.advance(const Duration(seconds: 31));
      await r.service.heartbeat(); // geo.current is null: it throws
      expect(r.posts, isEmpty);
      expect(r.service.running, isTrue);
    });
  });

  group('a phone that is not ready while the rider is online', () {
    test('resume with the permission gone: reported, no prompt, no stream', () async {
      final r = await _Rig.make(permission: LocationPermission.denied);
      await r.service.resume(activeDelivery: false);
      expect(r.gates, [LocationGate.denied]);
      expect(r.geo.permissionRequests, 0);
      expect(r.geo.streamsOpened, 0);
      expect(r.service.running, isFalse);

      r.geo.permission = LocationPermission.whileInUse;
      await r.service.resume(activeDelivery: false);
      expect(r.service.running, isTrue);
      expect(r.gates, [LocationGate.denied, null]);
    });

    test('resume says which: forever, location off, disclosure', () async {
      var r = await _Rig.make(permission: LocationPermission.deniedForever);
      await r.service.resume(activeDelivery: false);
      expect(r.gates, [LocationGate.deniedForever]);

      r = await _Rig.make(serviceEnabled: false);
      await r.service.resume(activeDelivery: false);
      expect(r.gates, [LocationGate.serviceOff]);

      r = await _Rig.make(accepted: false);
      await r.service.resume(activeDelivery: false);
      expect(r.gates, [LocationGate.needsDisclosure]);
    });

    test('permission revoked mid-shift: reported, the service waits', () async {
      final r = await _Rig.make();
      await r.service.start(activeDelivery: false);
      await r.reading(21.71, 81.53);
      expect(r.gates, isEmpty);

      r.geo.permission = LocationPermission.denied;
      r.geo.emitError(const PermissionDeniedException('revoked'));
      await pumpEventQueue();

      expect(r.gates, [LocationGate.denied]);
      expect(r.service.running, isFalse);
      expect(r.geo.streaming, isFalse);

      // Fixed, and the card asks again.
      r.geo.permission = LocationPermission.whileInUse;
      await r.service.resume(activeDelivery: false);
      expect(r.service.running, isTrue);
      expect(r.gates, [LocationGate.denied, null]);
    });

    test('phone location switched off mid-shift: reported as serviceOff', () async {
      final r = await _Rig.make();
      await r.service.start(activeDelivery: false);
      r.geo.serviceEnabled = false;
      r.geo.emitError(const LocationServiceDisabledException());
      await pumpEventQueue();
      expect(r.gates, [LocationGate.serviceOff]);
      expect(r.service.running, isFalse);
    });

    test('a heartbeat that finds location off reports it too', () async {
      final r = await _Rig.make();
      await r.service.start(activeDelivery: false);
      r.geo.serviceEnabled = false; // and geo.current is null: it throws
      r.clock.advance(const Duration(seconds: 31));
      await r.service.heartbeat();
      expect(r.gates, [LocationGate.serviceOff]);
      expect(r.service.running, isFalse);
    });

    test('an error while everything is still allowed is a blip', () async {
      final r = await _Rig.make();
      await r.service.start(activeDelivery: false);
      r.geo.emitError(const LocationServiceDisabledException());
      await pumpEventQueue();
      expect(r.gates, isEmpty);
      expect(r.service.running, isTrue);
    });

    // geolocator_android stops the phone's updates after
    // ERROR_WHILE_ACQUIRING_POSITION (a plain PlatformException) but leaves the
    // stream open: no more readings, while the card still says online. The
    // service opens a fresh stream instead.
    test('a stream the phone gave up on is opened again, and sharing goes on', () async {
      final r = await _Rig.make();
      await r.service.start(activeDelivery: false);
      expect(r.geo.streamsOpened, 1);

      r.geo.emitError(PlatformException(code: 'ERROR_WHILE_ACQUIRING_POSITION'));
      await pumpEventQueue();

      expect(r.geo.streamsCancelled, 1);
      expect(r.geo.streamsOpened, 2);
      expect(r.geo.streaming, isTrue);
      expect(r.service.running, isTrue);
      expect(r.gates, isEmpty);
      await r.reading(21.71, 81.53);
      expect(r.posts, [(21.71, 81.53)]);
    });

    test('a stream that ends while online is opened again', () async {
      final r = await _Rig.make();
      await r.service.start(activeDelivery: false);
      await r.geo.endStream();
      await pumpEventQueue();

      expect(r.geo.streamsOpened, 2);
      expect(r.geo.streaming, isTrue);
      await r.reading(21.71, 81.53);
      expect(r.posts, hasLength(1));
    });

    test('a stream that keeps failing is reopened at most once per 30 s', () async {
      final r = await _Rig.make();
      await r.service.start(activeDelivery: false);
      r.geo.emitError(const PositionUpdateException('x'));
      await pumpEventQueue();
      r.geo.emitError(const PositionUpdateException('x'));
      await pumpEventQueue();
      expect(r.geo.streamsOpened, 2, reason: 'the second failure waits');

      r.clock.advance(const Duration(seconds: 31));
      await r.service.heartbeat();
      expect(r.geo.streamsOpened, 3, reason: 'the heartbeat retries it');
      expect(r.geo.streaming, isTrue);
    });

    test('stopping clears what was reported', () async {
      final r = await _Rig.make(permission: LocationPermission.denied);
      await r.service.resume(activeDelivery: false);
      await r.service.stop();
      expect(r.gates, [LocationGate.denied, null]);
    });
  });

  group('runs that overlap', () {
    test('a slow post from before a stop cannot touch the next run', () async {
      final r = await _Rig.make();
      r.answer = (online: false, active: false);
      final slow = Completer<void>();
      r.hold = slow;
      await r.service.start(activeDelivery: false);
      await r.reading(21.71, 81.53); // posts, and waits
      expect(r.posts, hasLength(1));

      await r.service.stop();
      r.hold = null;
      await r.service.start(activeDelivery: false);

      slow.complete(); // the old post now answers "offline"
      await pumpEventQueue();
      expect(r.service.running, isTrue);
      expect(r.offlineSignals, 0);

      // And the new run was not held up by the old post being in flight.
      r.answer = (online: true, active: false);
      await r.reading(21.72, 81.54);
      expect(r.posts, hasLength(2));
    });

    test('a slow heartbeat reading from before a stop posts nothing', () async {
      final r = await _Rig.make();
      final slow = Completer<Position>();
      r.geo.currentCompleter = slow;
      await r.service.start(activeDelivery: false);
      r.clock.advance(const Duration(seconds: 31));
      final beat = r.service.heartbeat();
      await pumpEventQueue();
      expect(r.geo.currentPositionCalls, 1);

      await r.service.stop();
      r.geo.currentCompleter = null;
      await r.service.start(activeDelivery: false);
      slow.complete(fix(21.7, 81.5));
      await beat;
      expect(r.posts, isEmpty);
    });

    test('heartbeat ticks cannot stack readings', () async {
      final r = await _Rig.make();
      final slow = Completer<Position>();
      r.geo.currentCompleter = slow;
      await r.service.start(activeDelivery: false);
      r.clock.advance(const Duration(seconds: 31));
      final a = r.service.heartbeat();
      final b = r.service.heartbeat();
      final c = r.service.heartbeat();
      await pumpEventQueue();
      expect(r.geo.currentPositionCalls, 1);
      slow.complete(fix(21.7, 81.5));
      await Future.wait([a, b, c]);
      expect(r.posts, hasLength(1));
    });

    test('the heartbeat timer dies with the run', () async {
      final r = await _Rig.make(
        heartbeatEvery: const Duration(milliseconds: 10),
      );
      r.geo.current = fix(21.7, 81.5);
      await r.service.start(activeDelivery: false);
      r.clock.advance(const Duration(seconds: 31));
      await Future<void>.delayed(const Duration(milliseconds: 80));
      expect(r.geo.currentPositionCalls, greaterThanOrEqualTo(1));

      await r.service.stop();
      final calls = r.geo.currentPositionCalls;
      final posts = r.posts.length;
      r.clock.advance(const Duration(minutes: 5));
      await Future<void>.delayed(const Duration(milliseconds: 80));
      expect(r.geo.currentPositionCalls, calls);
      expect(r.posts, hasLength(posts));
    });

    test('a timer from an earlier run does nothing for the next', () async {
      final r = await _Rig.make(
        heartbeatEvery: const Duration(milliseconds: 10),
      );
      r.geo.current = fix(21.7, 81.5);
      await r.service.start(activeDelivery: false);
      await r.service.stop();
      await r.service.start(activeDelivery: false);
      // Not due yet in the new run, whatever the old timer would have said.
      await Future<void>.delayed(const Duration(milliseconds: 80));
      expect(r.geo.currentPositionCalls, 0);
    });
  });

  group('prompts and the phone pace', () {
    test('30 s idle on the phone, 10 s on a delivery, reopened on the switch', () async {
      final r = await _Rig.make();
      await r.service.start(activeDelivery: false);
      expect(
        (r.geo.lastSettings! as AndroidSettings).intervalDuration,
        const Duration(seconds: 30),
      );

      await r.service.setActiveDelivery(true);
      expect(r.geo.streamsOpened, 2);
      expect(r.geo.streamsCancelled, 1);
      expect(
        (r.geo.lastSettings! as AndroidSettings).intervalDuration,
        const Duration(seconds: 10),
      );

      await r.service.setActiveDelivery(true); // no change, no reopen
      expect(r.geo.streamsOpened, 2);

      await r.service.setActiveDelivery(false);
      expect(r.geo.streamsOpened, 3);
      expect(
        (r.geo.lastSettings! as AndroidSettings).intervalDuration,
        const Duration(seconds: 30),
      );
      expect(r.geo.streaming, isTrue);
    });

    test('a reopened stream keeps delivering', () async {
      final r = await _Rig.make();
      await r.service.start(activeDelivery: false);
      await r.service.setActiveDelivery(true);
      await r.reading(21.71, 81.53);
      expect(r.posts, hasLength(1));
    });
  });

  group('what the server says', () {
    test('online:false stops the stream and asks for a refresh', () async {
      final r = await _Rig.make();
      r.answer = (online: false, active: false);
      await r.service.start(activeDelivery: false);
      await r.reading(21.71, 81.53);

      expect(r.service.running, isFalse);
      expect(r.geo.streamsCancelled, 1);
      expect(r.geo.streaming, isFalse);
      expect(r.offlineSignals, 1);
    });

    test('online:false with a delivery in flight keeps posting at 10 s', () async {
      final r = await _Rig.make();
      r.answer = (online: false, active: true);
      await r.service.start(activeDelivery: true);
      await r.reading(21.71, 81.53);
      r.clock.advance(const Duration(seconds: 10));
      await r.reading(21.72, 81.54);
      r.clock.advance(const Duration(seconds: 10));
      await r.reading(21.73, 81.55);

      expect(r.posts, hasLength(3), reason: 'every 10 s, not stopped');
      expect(r.service.running, isTrue);
      expect(r.geo.streaming, isTrue);
      expect(r.offlineSignals, 0);
    });

    test('active:true from the server moves an idle run to the 10 s cadence', () async {
      final r = await _Rig.make();
      r.answer = (online: false, active: true);
      await r.service.start(activeDelivery: false);
      await r.reading(21.71, 81.53);
      expect(r.posts, hasLength(1));

      r.clock.advance(const Duration(seconds: 11)); // inside the 30 s idle cadence
      await r.reading(21.72, 81.54);
      expect(r.posts, hasLength(2));
      expect(r.service.running, isTrue);
      expect(r.offlineSignals, 0);
    });

    test('online:false and active:false stops, even after an active answer', () async {
      final r = await _Rig.make();
      r.answer = (online: false, active: true);
      await r.service.start(activeDelivery: true);
      await r.reading(21.71, 81.53);
      expect(r.service.running, isTrue);

      r.answer = (online: false, active: false); // the delivery is over
      r.clock.advance(const Duration(seconds: 10));
      await r.reading(21.72, 81.54);
      expect(r.service.running, isFalse);
      expect(r.geo.streaming, isFalse);
      expect(r.offlineSignals, 1);
    });

    test('online:true with no delivery keeps running', () async {
      final r = await _Rig.make();
      r.answer = (online: true, active: false);
      await r.service.start(activeDelivery: false);
      await r.reading(21.71, 81.53);
      expect(r.service.running, isTrue);
      expect(r.offlineSignals, 0);
    });

    test('online:false in an error body is not "offline" (presence failed)', () async {
      final r = await _Rig.make();
      r.failWith = ApiException(
        500,
        'server_error',
        body: {'error': 'server_error', 'online': false, 'active': false},
      );
      await r.service.start(activeDelivery: false);
      await r.reading(21.71, 81.53);
      expect(r.service.running, isTrue);
      expect(r.offlineSignals, 0);
    });

    test('503 migration_pending: keeps running, tries once per 2 min', () async {
      final r = await _Rig.make();
      r.failWith = ApiException(503, 'migration_pending');
      await r.service.start(activeDelivery: true); // even on the fast cadence
      await r.reading(21.71, 81.53);
      expect(r.posts, hasLength(1));
      expect(r.service.running, isTrue);

      for (var i = 0; i < 11; i++) {
        r.clock.advance(const Duration(seconds: 10));
        await r.reading(21.71, 81.53);
      }
      expect(r.posts, hasLength(1), reason: '110 s in: still waiting');

      r.clock.advance(const Duration(seconds: 10)); // 120 s
      await r.reading(21.71, 81.54);
      expect(r.posts, hasLength(2));

      // A good answer ends the back-off.
      r.failWith = null;
      r.clock.advance(const Duration(minutes: 2));
      await r.reading(21.71, 81.55);
      expect(r.posts, hasLength(3));
      r.clock.advance(const Duration(seconds: 10));
      await r.reading(21.71, 81.56);
      expect(r.posts, hasLength(4));
    });

    test('a dead network does not stop the service', () async {
      final r = await _Rig.make();
      r.failWith = ApiException(0, 'network');
      await r.service.start(activeDelivery: false);
      await r.reading(21.71, 81.53);
      expect(r.service.running, isTrue);
      expect(r.offlineSignals, 0);
    });
  });

  group('stop()', () {
    test('cancels the stream, and is harmless twice', () async {
      final r = await _Rig.make();
      await r.service.start(activeDelivery: false);
      await r.service.stop();
      expect(r.geo.streamsCancelled, 1);
      expect(r.service.running, isFalse);
      await r.service.stop();
      expect(r.geo.streamsCancelled, 1);
    });

    test('can start again; the first fix of a new shift is immediate', () async {
      final r = await _Rig.make();
      await r.service.start(activeDelivery: false);
      await r.reading(21.71, 81.53);
      await r.service.stop();
      await r.service.start(activeDelivery: false);
      await r.reading(21.72, 81.54);
      expect(r.posts, hasLength(2));
    });
  });

  group('going online (the availability card)', () {
    testWidgets('first time: the disclosure comes first; Not now stays offline', (
      tester,
    ) async {
      final h = await _pumpCard(tester, accepted: false);
      await _tap(tester, _switch);

      expect(find.text('Continue'), findsOneWidget);
      expect(find.text('Not now'), findsOneWidget);

      await _tap(tester, find.text('Not now'));
      expect(h.repo.statusCalls, isEmpty);
      expect(_switchIs(false), findsOneWidget);
      expect(h.geo.streamsOpened, 0);
      expect(h.prefs.getBool(_prefKey), isNot(true));
    });

    testWidgets('Continue is remembered; then online, and sharing starts', (
      tester,
    ) async {
      final h = await _pumpCard(tester, accepted: false);
      await _tap(tester, _switch);
      await _tap(tester, find.text('Continue'));

      expect(h.prefs.getBool(_prefKey), isTrue);
      expect(h.repo.statusCalls, ['online']);
      expect(h.geo.streamsOpened, 1);
      expect(_switchIs(true), findsOneWidget);

      // Going offline stops it; the next time there is no disclosure.
      await _tap(tester, _switch);
      expect(h.repo.statusCalls, ['online', 'offline']);
      expect(h.geo.streamsCancelled, 1);
      await _tap(tester, _switch);
      expect(find.text('Continue'), findsNothing);
      expect(h.repo.statusCalls, ['online', 'offline', 'online']);
    });

    testWidgets('permission denied: says so, offers Open settings, stays offline', (
      tester,
    ) async {
      final h = await _pumpCard(tester, permission: LocationPermission.denied);
      await _tap(tester, _switch);

      expect(
        find.text('Deligro needs your location to send you orders.'),
        findsOneWidget,
      );
      expect(h.repo.statusCalls, isEmpty);
      expect(_switchIs(false), findsOneWidget);

      await _tap(tester, find.text('Open settings'));
      expect(h.geo.appSettingsOpened, 1);
    });

    testWidgets('denied for good: the same message, Open settings', (tester) async {
      final h = await _pumpCard(
        tester,
        permission: LocationPermission.deniedForever,
      );
      await _tap(tester, _switch);
      expect(
        find.text('Deligro needs your location to send you orders.'),
        findsOneWidget,
      );
      await _tap(tester, find.text('Open settings'));
      expect(h.geo.appSettingsOpened, 1);
      expect(h.repo.statusCalls, isEmpty);
    });

    testWidgets('phone location off: a Turn on location prompt', (tester) async {
      final h = await _pumpCard(tester, serviceEnabled: false);
      await _tap(tester, _switch);

      expect(find.text('Turn on location'), findsOneWidget);
      expect(h.repo.statusCalls, isEmpty);

      await _tap(tester, find.text('Turn on location'));
      expect(h.geo.locationSettingsOpened, 1);
    });

    testWidgets('the notice goes away when the rider tries again and it works', (
      tester,
    ) async {
      final h = await _pumpCard(tester, permission: LocationPermission.denied);
      await _tap(tester, _switch);
      expect(find.text('Open settings'), findsOneWidget);

      h.geo.permission = LocationPermission.whileInUse;
      await _tap(tester, _switch);
      expect(find.text('Open settings'), findsNothing);
      expect(h.repo.statusCalls, ['online']);
    });

    testWidgets('if setStatus fails the service never starts', (tester) async {
      final h = await _pumpCard(tester);
      h.repo.statusError = ApiException(409, 'active_delivery');
      await _tap(tester, _switch);

      expect(h.repo.statusCalls, ['online']);
      expect(h.geo.streamsOpened, 0);
      expect(_switchIs(false), findsOneWidget);
    });

    testWidgets('already online when the app opens: sharing resumes', (
      tester,
    ) async {
      final h = await _pumpCard(tester, startOnline: true);
      expect(h.geo.streamsOpened, 1);
      expect(_switchIs(true), findsOneWidget);
    });

    testWidgets('already online but the permission is gone: told, with Open settings', (
      tester,
    ) async {
      final h = await _pumpCard(
        tester,
        startOnline: true,
        permission: LocationPermission.deniedForever,
      );
      expect(h.geo.streamsOpened, 0);
      expect(tester.takeException(), isNull);
      expect(_switchIs(true), findsOneWidget);
      expect(
        find.text('Deligro needs your location to send you orders.'),
        findsOneWidget,
      );
      await _tap(tester, find.text('Open settings'));
      expect(h.geo.appSettingsOpened, 1);
    });

    testWidgets('online, phone location off: a Turn on location prompt', (
      tester,
    ) async {
      final h = await _pumpCard(tester, startOnline: true, serviceEnabled: false);
      expect(find.byKey(const Key('location-notice')), findsOneWidget);
      await _tap(tester, find.text('Turn on location'));
      expect(h.geo.locationSettingsOpened, 1);
    });

    testWidgets('back from settings with it fixed: sharing starts, the notice goes', (
      tester,
    ) async {
      final h = await _pumpCard(tester, startOnline: true, serviceEnabled: false);
      expect(find.byKey(const Key('location-notice')), findsOneWidget);

      h.geo.serviceEnabled = true;
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
      await _settle(tester);

      expect(h.geo.streamsOpened, 1);
      expect(find.byKey(const Key('location-notice')), findsNothing);
    });

    testWidgets('online, disclosure never accepted here: Review, then sharing starts', (
      tester,
    ) async {
      final h = await _pumpCard(tester, startOnline: true, accepted: false);
      expect(find.text('Review'), findsOneWidget);
      expect(h.geo.streamsOpened, 0);

      await _tap(tester, find.text('Review'));
      await _tap(tester, find.text('Continue'));

      expect(h.prefs.getBool(_prefKey), isTrue);
      expect(h.geo.streamsOpened, 1);
      expect(find.byKey(const Key('location-notice')), findsNothing);
    });

    testWidgets('permission revoked mid-shift: the card says so', (tester) async {
      final h = await _pumpCard(tester, startOnline: true);
      expect(h.geo.streamsOpened, 1);
      expect(find.byKey(const Key('location-notice')), findsNothing);

      h.geo.permission = LocationPermission.denied;
      h.geo.emitError(const PermissionDeniedException('revoked'));
      await _settle(tester);

      expect(find.byKey(const Key('location-notice')), findsOneWidget);
      expect(find.text('Open settings'), findsOneWidget);
      expect(h.geo.streaming, isFalse);
    });
  });

  group('stopping with the session', () {
    test('signing out stops it', () async {
      final h = await _container();
      await h.container
          .read(locationServiceProvider)
          .start(activeDelivery: false);
      expect(h.geo.streaming, isTrue);

      h.uid.set(null);
      await pumpEventQueue();
      expect(h.geo.streaming, isFalse);
    });

    test('a different rider signing in stops it', () async {
      final h = await _container();
      await h.container
          .read(locationServiceProvider)
          .start(activeDelivery: false);
      h.uid.set('rider-2');
      await pumpEventQueue();
      expect(h.geo.streaming, isFalse);
    });

    test('the gate sending the user to /not-rider stops it', () async {
      final h = await _container();
      await h.container
          .read(locationServiceProvider)
          .start(activeDelivery: false);
      h.meError.set(ApiException(403, 'not_rider'));
      await pumpEventQueue();
      expect(h.geo.streaming, isFalse);
    });

    test('the gate sending the user to /needs-update stops it (404, not_configured)', () async {
      for (final e in [
        ApiException(404, 'not_found'),
        ApiException(404, 'http_404'),
        ApiException(503, 'not_configured'),
      ]) {
        final h = await _container();
        await h.container
            .read(locationServiceProvider)
            .start(activeDelivery: false);
        h.meError.set(e);
        await pumpEventQueue();
        expect(h.geo.streaming, isFalse, reason: '$e');
        h.container.dispose();
      }
    });

    test('a 5xx or an edge page on a refresh does not stop it (500, 502, 504, 503 server_error, http_503)', () async {
      for (final e in [
        ApiException(500, 'server_error'),
        ApiException(502, 'http_502'),
        ApiException(504, 'http_504'),
        ApiException(503, 'migration_pending'),
        ApiException(503, 'http_503'), // the edge's non-JSON 503
      ]) {
        final h = await _container(online: true);
        await pumpEventQueue();
        expect(h.geo.streaming, isTrue, reason: 'online rider: $e');
        h.meError.set(e);
        await pumpEventQueue();
        expect(h.geo.streaming, isTrue, reason: '$e');
        h.container.dispose();
      }
    });

    test('a rider with a delivery in flight keeps sharing while the server says not online', () async {
      final h = await _container(online: false, delivery: 'd-1');
      await pumpEventQueue();
      expect(h.geo.streaming, isTrue, reason: 'resumed for the delivery');
    });

    test('an offline rider with no delivery is not started', () async {
      final h = await _container(online: false);
      await pumpEventQueue();
      expect(h.geo.streaming, isFalse);
    });

    test('an online rider starts sharing again once /me answers again', () async {
      final h = await _container(online: true);
      await pumpEventQueue();
      expect(h.geo.streaming, isTrue, reason: 'resumed for an online rider');

      h.meError.set(ApiException(404, 'not_found'));
      await pumpEventQueue();
      expect(h.geo.streaming, isFalse);

      h.meError.set(null);
      await pumpEventQueue();
      expect(h.geo.streaming, isTrue);
    });

    test('a lost connection on a refresh does not stop it', () async {
      final h = await _container();
      await h.container
          .read(locationServiceProvider)
          .start(activeDelivery: false);
      h.meError.set(ApiException(0, 'network'));
      await pumpEventQueue();
      expect(h.geo.streaming, isTrue);
    });

    test('the provider being disposed stops it', () async {
      final h = await _container();
      await h.container
          .read(locationServiceProvider)
          .start(activeDelivery: false);
      h.container.dispose();
      await pumpEventQueue();
      expect(h.geo.streaming, isFalse);
    });
  });

  group('driven by the board (ruling R17)', () {
    RiderActive delivery(String status) =>
        RiderActive.fromJson(FixtureData.active(status, now: DateTime.utc(2026, 10, 22, 9)));

    test('a live delivery on the board: 10 s; no delivery: back to 30 s', () async {
      final h = await _container(online: true);
      await pumpEventQueue();
      expect(h.geo.streaming, isTrue);
      expect(h.interval, const Duration(seconds: 30));

      await h.cache.save(delivery('on_the_way'));
      await pumpEventQueue();
      expect(h.interval, const Duration(seconds: 10));

      await h.cache.clear(); // the board came back with no delivery
      await pumpEventQueue();
      expect(h.interval, const Duration(seconds: 30));
      expect(h.geo.streaming, isTrue, reason: 'still online');
    });

    test('a finished delivery on the board counts as none', () async {
      final h = await _container(online: true);
      await pumpEventQueue();
      await h.cache.save(delivery('on_the_way'));
      await pumpEventQueue();
      await h.cache.save(delivery('delivered'));
      await pumpEventQueue();
      expect(h.interval, const Duration(seconds: 30));
    });

    test('an offline rider carrying an order shares at 10 s, and stops when it is over', () async {
      final h = await _container(online: false);
      await pumpEventQueue();
      expect(h.geo.streaming, isFalse);

      await h.cache.save(delivery('picked_up'));
      await pumpEventQueue();
      expect(h.geo.streaming, isTrue, reason: 'carrying an order, whatever online says');
      expect(h.interval, const Duration(seconds: 10));

      await h.cache.clear();
      await pumpEventQueue();
      expect(h.geo.streaming, isFalse, reason: 'neither online nor carrying');
    });

    test('the board saying "no delivery" outranks a stale /me', () async {
      final h = await _container(online: false, delivery: 'd-1');
      await pumpEventQueue();
      expect(h.geo.streaming, isTrue, reason: '/me says on a delivery');
      await h.cache.clear();
      await pumpEventQueue();
      expect(h.geo.streaming, isFalse);
    });

    test('going offline with no delivery clears a suspended gate', () async {
      final h = await _container(online: true);
      await pumpEventQueue();
      expect(h.geo.streaming, isTrue);

      h.geo.permission = LocationPermission.denied;
      h.geo.emitError(const PermissionDeniedException('revoked'));
      await pumpEventQueue();
      expect(h.container.read(locationGateProvider), LocationGate.denied);
      expect(h.service.running, isFalse);

      h.online.set(false);
      await pumpEventQueue();
      expect(h.container.read(locationGateProvider), isNull, reason: 'nothing for an offline rider to fix');
    });

    test('a suspended gate stays while the rider still carries an order', () async {
      final h = await _container(online: true);
      await pumpEventQueue();
      await h.cache.save(delivery('on_the_way'));
      await pumpEventQueue();
      h.geo.permission = LocationPermission.denied;
      h.geo.emitError(const PermissionDeniedException('revoked'));
      await pumpEventQueue();
      h.online.set(false);
      await pumpEventQueue();
      expect(h.container.read(locationGateProvider), LocationGate.denied);
    });

    test('the board answering "no delivery" again and again leaves a reported gate alone', () async {
      final h = await _container(online: false);
      await pumpEventQueue();
      await h.cache.clear(); // the board's first answer
      await pumpEventQueue();
      h.service.report(LocationGate.denied); // a try to go online stopped short
      await h.cache.clear(); // the next poll, 5 s later
      await pumpEventQueue();
      expect(h.container.read(locationGateProvider), LocationGate.denied);
    });

    test('a server that says "offline" while /me says online cannot loop it: one resume a minute', () async {
      final h = await _container(online: true);
      await pumpEventQueue();
      expect(h.geo.streamsOpened, 1);

      h.repo.answer = (online: false, active: false);
      h.geo.emit(fix(21.71, 81.53));
      await pumpEventQueue();
      // Stopped, /me asked again, which still says online: resumed once.
      expect(h.geo.streamsOpened, 2);

      h.geo.emit(fix(21.71, 81.53));
      await pumpEventQueue();
      expect(h.geo.streaming, isFalse, reason: 'the second resume within a minute is held back');
      expect(h.geo.streamsOpened, 2);

      h.clock.advance(const Duration(seconds: 61));
      h.container.invalidate(meProvider);
      await pumpEventQueue();
      expect(h.geo.streamsOpened, 3, reason: 'a minute later it may try again');
    });

    test('the server saying "offline" forgets the board\'s last word: /me decides', () async {
      final h = await _container(online: false); // /me: offline, no delivery
      await pumpEventQueue();
      await h.cache.save(delivery('on_the_way'));
      await pumpEventQueue();
      expect(h.geo.streaming, isTrue, reason: 'the board said carrying');

      h.repo.answer = (online: false, active: false); // ops took the order back
      h.geo.emit(fix(21.71, 81.53));
      await pumpEventQueue();
      expect(h.geo.streaming, isFalse, reason: 'not resumed on a board answer the server has overtaken');
    });

    test('a different rider signing in is not held back by the last rider\'s "offline"', () async {
      final h = await _container(online: true);
      await pumpEventQueue();
      h.repo.answer = (online: false, active: false);
      h.geo.emit(fix(21.71, 81.53));
      await pumpEventQueue();
      expect(h.geo.streamsOpened, 2, reason: 'stopped, then one silent resume');

      h.uid.set('rider-2');
      await pumpEventQueue();
      expect(h.geo.streaming, isFalse);
      h.repo.answer = (online: true, active: false);
      h.container.invalidate(meProvider);
      await pumpEventQueue();
      expect(h.geo.streamsOpened, 3, reason: 'a new session starts with no back-off');
    });

    test('a step saved on Home goes after the next location post that works (I-4)', () async {
      final jobs = _QueueJobs()..offline = true;
      final h = await _container(online: true, jobs: jobs);
      h.container.listen(actionQueueProvider, (_, _) {});
      await pumpEventQueue();
      // No signal: the step waits. Nothing asks the board (Home is showing).
      final out = await h.container.read(actionQueueProvider).submit(QueuedAction.create(
            orderId: 'o-1',
            action: 'arrive_drop',
            now: DateTime.utc(2026, 10, 22, 10),
          ));
      expect(out.kind, ActionOutcomeKind.queued);
      jobs.offline = false;
      h.geo.emit(fix(21.71, 81.53));
      await pumpEventQueue();
      expect(h.repo.posts, 1);
      expect(jobs.sent, ['arrive_drop:o-1']);
      expect(h.container.read(actionQueueProvider).current, isEmpty);
    });

    test('every reading reaches the screen, throttled or not', () async {
      final h = await _container(online: true);
      await pumpEventQueue();
      h.geo.emit(fix(21.71, 81.53));
      await pumpEventQueue();
      h.geo.emit(fix(21.72, 81.54)); // inside the 30 s throttle: not posted
      await pumpEventQueue();
      expect(h.repo.posts, 1);
      final latest = h.container.read(latestFixProvider);
      expect((latest?.lat, latest?.lng), (21.72, 81.54));
    });
  });

  group('the disclosure screen', () {
    testWidgets("says what, when, why, who and how to stop, in the registry's words", (tester) async {
      await _pumpDisclosure(tester);
      final p = riderPrivacy.permission('rider_location_foreground');
      for (final t in [p.title, p.collected, p.when, p.why, p.sent, p.kept, p.ifDenied, p.revoke]) {
        expect(find.text(t), findsWidgets, reason: t);
      }
      // Google Play's wording for location that goes on after the app is left.
      expect(find.textContaining('even when the app is closed or not in use'), findsOneWidget);
    });

    test('new wording is shown again: the stored answer carries its version', () {
      final version = riderPrivacy.permission('rider_location_foreground').version;
      expect(locationDisclosureKey, endsWith('_v$version'));
      expect(autoOnlineDisclosureKey, endsWith('_v$version'));
    });

    testWidgets('Settings opens it for reading', (tester) async {
      SharedPreferences.setMockInitialValues({});
      GeolocatorPlatform.instance = FakeGeolocator();
      final container = ProviderContainer(
        overrides: [
          prefsProvider.overrideWithValue(
            await SharedPreferences.getInstance(),
          ),
          riderRepoProvider.overrideWithValue(_FakeRepo()),
        ],
      );
      addTearDown(container.dispose);
      final router = GoRouter(
        routes: [
          GoRoute(path: '/', builder: (_, _) => const SettingsScreen()),
          locationDisclosureRoute,
        ],
      );
      await tester.pumpWidget(
        UncontrolledProviderScope(
          container: container,
          child: MaterialApp.router(
            theme: buildTheme(Brightness.light),
            routerConfig: router,
          ),
        ),
      );
      await _settle(tester);
      await _tap(tester, find.byKey(const Key('row-location')));
      expect(find.textContaining('even when the app is closed'), findsWidgets);
      expect(find.text('Not now'), findsNothing);
      await _tap(tester, find.text('Close'));
      expect(find.byKey(const Key('row-location')), findsOneWidget);
    });
  });
}

// ---------------------------------------------------------------------------

final _switch = find.byKey(const Key('availability-switch'));

/// Home's switch has no words: it is on or off.
Finder _switchIs(bool on) => find.descendant(
      of: _switch,
      matching: find.byWidgetPredicate((w) => w is Switch && w.value == on),
    );

Future<void> _settle(WidgetTester tester, {int rounds = 8}) async {
  for (var i = 0; i < rounds; i++) {
    await tester.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 10)),
    );
    await tester.pump(const Duration(milliseconds: 60));
  }
}

Future<void> _tap(WidgetTester tester, Finder f) async {
  await tester.ensureVisible(f);
  await tester.pump();
  await tester.tap(f);
  await _settle(tester);
}

/// Just the parts of the website the location flow talks to.
class _QueueJobs implements JobsRepository {
  bool offline = false;
  final sent = <String>[];

  @override
  Future<ActionOutcome> act(QueuedAction a) async {
    if (offline) throw ApiException(0, 'network');
    sent.add('${a.action}:${a.orderId}');
    return ActionOutcome(ActionOutcomeKind.applied, actionId: a.actionId, orderId: a.orderId);
  }

  @override
  dynamic noSuchMethod(Invocation i) => throw UnimplementedError('${i.memberName}');
}

class _FakeRepo implements RiderRepository {
  final statusCalls = <String>[];
  Object? statusError;

  @override
  Future<RiderAvailabilityDto> setStatus(String action, {int? minutes}) async {
    statusCalls.add(action);
    final e = statusError;
    if (e != null) throw e;
    return RiderAvailabilityDto(
      isOnline: action != 'offline',
      onlineSince: action == 'online' ? DateTime.now() : null,
      lastFixAt: action == 'online' ? DateTime.now() : null,
    );
  }

  /// What the website answers a post.
  _Answer answer = (online: true, active: false);
  int posts = 0;

  @override
  Future<_Answer> postLocation(double lat, double lng) async {
    posts++;
    return answer;
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class _Cell<T> extends Notifier<T> {
  _Cell(this._initial);
  final T _initial;
  @override
  T build() => _initial;
  void set(T v) => state = v;
}

NotifierProvider<_Cell<T>, T> _cell<T>(T initial) =>
    NotifierProvider<_Cell<T>, T>(() => _Cell(initial));

class _Handle<T> {
  _Handle(this._c, this._p);
  final ProviderContainer _c;
  final NotifierProvider<_Cell<T>, T> _p;
  void set(T v) => _c.read(_p.notifier).set(v);
}

class _CardHarness {
  _CardHarness(this.repo, this.geo, this.prefs);
  final _FakeRepo repo;
  final FakeGeolocator geo;
  final SharedPreferences prefs;
}

Future<_CardHarness> _pumpCard(
  WidgetTester tester, {
  bool accepted = true,
  LocationPermission permission = LocationPermission.whileInUse,
  bool serviceEnabled = true,
  bool startOnline = false,
}) async {
  tester.view.physicalSize = const Size(360 * 3, 800 * 3);
  tester.view.devicePixelRatio = 3;
  addTearDown(tester.view.reset);

  SharedPreferences.setMockInitialValues({if (accepted) _prefKey: true});
  final prefs = await SharedPreferences.getInstance();
  final geo = FakeGeolocator(
    permission: permission,
    serviceEnabled: serviceEnabled,
  );
  GeolocatorPlatform.instance = geo;
  final repo = _FakeRepo();
  final availability = startOnline
      ? RiderAvailabilityDto(
          isOnline: true,
          onlineSince: DateTime.now(),
          lastFixAt: DateTime.now(),
        )
      : RiderAvailabilityDto.offline;
  final container = ProviderContainer(
    overrides: [
      prefsProvider.overrideWithValue(prefs),
      riderRepoProvider.overrideWithValue(repo),
      locationHeartbeatProvider.overrideWithValue(null),
      meProvider.overrideWith(
        (ref) async =>
            RiderMe(id: 'rider-1', availability: availability, phase: 'offline'),
      ),
    ],
  );
  addTearDown(container.dispose);

  final router = GoRouter(
    routes: [
      GoRoute(
        path: '/',
        builder: (_, _) => const Scaffold(
          body: SingleChildScrollView(
            child: Column(children: [AvailabilityToggle(), AvailabilityCard()]),
          ),
        ),
      ),
      locationDisclosureRoute,
    ],
  );
  await tester.pumpWidget(
    UncontrolledProviderScope(
      container: container,
      child: MaterialApp.router(
        theme: buildTheme(Brightness.light),
        routerConfig: router,
      ),
    ),
  );
  await _settle(tester);
  return _CardHarness(repo, geo, prefs);
}

Future<void> _pumpDisclosure(WidgetTester tester) async {
  tester.view.physicalSize = const Size(360 * 3, 800 * 3);
  tester.view.devicePixelRatio = 3;
  addTearDown(tester.view.reset);
  SharedPreferences.setMockInitialValues({});
  GeolocatorPlatform.instance = FakeGeolocator();
  final container = ProviderContainer(
    overrides: [
      prefsProvider.overrideWithValue(await SharedPreferences.getInstance()),
      riderRepoProvider.overrideWithValue(_FakeRepo()),
    ],
  );
  addTearDown(container.dispose);
  await tester.pumpWidget(
    UncontrolledProviderScope(
      container: container,
      child: MaterialApp(
        theme: buildTheme(Brightness.light),
        home: const LocationDisclosureScreen(decision: true),
      ),
    ),
  );
  await _settle(tester);
}

class _SessionHarness {
  _SessionHarness(this.container, this.geo, this.uid, this.meError, this.repo, this.clock, this.online);
  final ProviderContainer container;
  final FakeGeolocator geo;
  final _Handle<String?> uid;
  final _Handle<Object?> meError;
  final _FakeRepo repo;
  final _Clock clock;
  final _Handle<bool> online;

  ActiveDeliveryCache get cache => container.read(activeCacheProvider);
  LocationService get service => container.read(locationServiceProvider);

  Duration? get interval => (geo.lastSettings as AndroidSettings?)?.intervalDuration;
}

Future<_SessionHarness> _container({
  bool online = false,
  String? delivery,
  JobsRepository? jobs,
}) async {
  SharedPreferences.setMockInitialValues({_prefKey: true});
  final geo = FakeGeolocator();
  GeolocatorPlatform.instance = geo;
  final uidCell = _cell<String?>('rider-1');
  final errCell = _cell<Object?>(null);
  final onlineCell = _cell<bool>(online);
  final repo = _FakeRepo();
  final clock = _Clock();
  final container = ProviderContainer(
    overrides: [
      prefsProvider.overrideWithValue(await SharedPreferences.getInstance()),
      riderRepoProvider.overrideWithValue(repo),
      clockProvider.overrideWithValue(clock.call),
      userIdProvider.overrideWith((ref) => ref.watch(uidCell)),
      if (jobs != null) jobsRepoProvider.overrideWithValue(jobs),
      meProvider.overrideWith((ref) async {
        final e = ref.watch(errCell);
        if (e != null) throw e;
        return RiderMe(
          // /me answers for whoever is signed in.
          id: ref.read(uidCell) ?? 'rider-1',
          availability: ref.watch(onlineCell)
              ? RiderAvailabilityDto(isOnline: true, onlineSince: DateTime.now())
              : RiderAvailabilityDto.offline,
          phase: 'offline',
          activeDeliveryId: delivery,
        );
      }),
    ],
  );
  addTearDown(container.dispose);
  // The app reads the service at start; the session listeners live in it.
  container.listen(locationServiceProvider, (_, _) {});
  await container.read(meProvider.future);
  return _SessionHarness(
    container,
    geo,
    _Handle(container, uidCell),
    _Handle(container, errCell),
    repo,
    clock,
    _Handle(container, onlineCell),
  );
}
