// The permission code the four apps share (third_party/deligro_privacy), with a stand-in phone.
// Deligro explains first, the phone asks second, and a no is not argued with.

import 'dart:io';

import 'package:deligro_privacy/deligro_privacy.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

class FakePhone implements PermissionDevice {
  DeviceState now = DeviceState.prompt;
  DeviceAnswer answer = DeviceAnswer.granted;
  Object? failWith;
  int asks = 0;
  int settingsOpened = 0;

  @override
  Future<DeviceState> state(DeviceCapability capability) async => now;

  @override
  Future<DeviceAnswer> request(DeviceCapability capability) async {
    asks++;
    if (failWith case final e?) throw e;
    if (answer == DeviceAnswer.granted) now = DeviceState.granted;
    return answer;
  }

  @override
  Future<void> openSettings() async => settingsOpened++;
}

const _id = 'customer_notifications';

class _World {
  final phone = FakePhone();
  final prefs = <String, String>{};
  final events = <String>[];
  late final gate = PermissionGate(
    registry: customerPrivacy,
    device: phone,
    read: (k) => prefs[k],
    write: (k, v) async => prefs[k] = v,
    post: (e) async => events.add('${e['permission']}:${e['event']}:${e['version']}'),
  );
  late BuildContext context;

  Future<void> pump(WidgetTester tester, [Widget child = const SizedBox()]) => tester.pumpWidget(
    MaterialApp(
      home: Scaffold(
        body: Builder(
          builder: (c) {
            context = c;
            return SingleChildScrollView(child: child);
          },
        ),
      ),
    ),
  );

  /// Asks, taps [button] on the sheet that comes up, and answers what came of it.
  Future<PermissionOutcome> ask(WidgetTester tester, {String? button, bool tapped = true}) async {
    final done = tapped ? gate.ask(context, _id) : gate.suggest(context, _id);
    await tester.pumpAndSettle();
    if (button != null) {
      await tester.tap(find.byKey(Key(button)));
      await tester.pumpAndSettle();
    }
    return done;
  }
}

final _sheet = find.byKey(const Key('permission-enable'));
final _card = find.byKey(const Key('permission-card-$_id'));

void main() {
  group('what comes next', () {
    PermissionStep step(DeviceState s, AskMemory m, {bool tapped = true, int version = 2}) =>
        permissionStep(s, m, version, tapped: tapped);

    test('the phone decides first', () {
      expect(step(DeviceState.granted, const AskMemory(refused: true)), PermissionStep.ready);
      expect(step(DeviceState.unsupported, const AskMemory()), PermissionStep.unsupported);
      expect(step(DeviceState.denied, const AskMemory()), PermissionStep.blocked);
    });

    test('explained once per wording', () {
      expect(step(DeviceState.prompt, const AskMemory()), PermissionStep.explain);
      expect(step(DeviceState.prompt, const AskMemory(accepted: 2)), PermissionStep.system);
      expect(step(DeviceState.prompt, const AskMemory(accepted: 1)), PermissionStep.explain);
    });

    test('after a no, only a tap brings it back', () {
      for (final m in const [AskMemory(declined: 2), AskMemory(accepted: 2, refused: true)]) {
        expect(step(DeviceState.prompt, m, tapped: false), PermissionStep.leave);
        expect(step(DeviceState.prompt, m), isNot(PermissionStep.leave));
      }
      expect(step(DeviceState.denied, const AskMemory(), tapped: false), PermissionStep.leave);
    });
  });

  group('the gate', () {
    testWidgets('explains before the phone asks', (tester) async {
      final w = _World();
      await w.pump(tester);
      final done = w.gate.ask(w.context, _id);
      await tester.pumpAndSettle();
      final item = customerPrivacy.permission(_id);
      expect(find.text(item.title), findsOneWidget);
      expect(find.text(item.summary), findsOneWidget);
      expect(find.text('Learn more'), findsOneWidget);
      expect(find.text('Not now'), findsOneWidget);
      expect(find.textContaining('Allow to continue'), findsNothing);
      expect(w.phone.asks, 0);

      await tester.tap(find.byKey(const Key('permission-learn-more')));
      await tester.pumpAndSettle();
      expect(find.textContaining(item.sent, findRichText: true), findsOneWidget);
      expect(w.phone.asks, 0);

      await tester.tap(_sheet);
      await tester.pumpAndSettle();
      expect(await done, PermissionOutcome.granted);
      expect(w.phone.asks, 1);
      expect(w.events, ['$_id:explained:1', '$_id:granted:1']);
    });

    testWidgets('Not now asks the phone nothing, and a screen stays quiet after it', (tester) async {
      final w = _World();
      await w.pump(tester);
      expect(await w.ask(tester, button: 'permission-not-now', tapped: false), PermissionOutcome.notNow);
      expect(await w.ask(tester, tapped: false), PermissionOutcome.notNow);
      expect(_sheet, findsNothing);
      expect(await w.gate.mayOffer(_id), isFalse);
      expect(w.phone.asks, 0);
      expect(w.events, ['$_id:explained:1', '$_id:not_now:1']);

      // A tap on the feature is the person asking.
      expect(await w.ask(tester, button: 'permission-enable'), PermissionOutcome.granted);
    });

    testWidgets('closing the sheet is Not now', (tester) async {
      final w = _World();
      await w.pump(tester);
      final done = w.gate.ask(w.context, _id);
      await tester.pumpAndSettle();
      await tester.tapAt(const Offset(20, 20));
      await tester.pumpAndSettle();
      expect(await done, PermissionOutcome.notNow);
      expect(w.phone.asks, 0);
    });

    testWidgets('a no in the phone is not followed by another question', (tester) async {
      final w = _World()..phone.answer = DeviceAnswer.denied;
      await w.pump(tester);
      expect(await w.ask(tester, button: 'permission-enable'), PermissionOutcome.denied);
      expect(w.events.last, '$_id:denied:1');
      expect(await w.ask(tester, tapped: false), PermissionOutcome.notNow);
      expect(w.phone.asks, 1);
    });

    testWidgets('off in the phone: says how to turn it on, opens settings only on a tap', (tester) async {
      final w = _World()..phone.now = DeviceState.denied;
      await w.pump(tester);
      expect(await w.ask(tester, button: 'permission-close'), PermissionOutcome.blocked);
      expect(w.phone.settingsOpened, 0);
      expect(await w.ask(tester, button: 'permission-open-settings'), PermissionOutcome.blocked);
      expect(w.phone.settingsOpened, 1);
      expect(w.phone.asks, 0);
    });

    testWidgets('taken back in Settings counts at once', (tester) async {
      final w = _World();
      await w.pump(tester);
      expect(await w.ask(tester, button: 'permission-enable'), PermissionOutcome.granted);
      w.phone.now = DeviceState.denied;
      expect(await w.ask(tester, button: 'permission-close'), PermissionOutcome.blocked);
    });

    testWidgets('two taps show one explanation', (tester) async {
      final w = _World();
      await w.pump(tester);
      final a = w.gate.ask(w.context, _id);
      final b = w.gate.ask(w.context, _id);
      await tester.pumpAndSettle();
      expect(_sheet, findsOneWidget);
      await tester.tap(_sheet);
      await tester.pumpAndSettle();
      expect((await a, await b), (PermissionOutcome.granted, PermissionOutcome.granted));
      expect(w.phone.asks, 1);
    });

    testWidgets('a phone or server that fails breaks nothing', (tester) async {
      final phone = FakePhone()..failWith = StateError('no plugin');
      final gate = PermissionGate(
        registry: customerPrivacy,
        device: phone,
        read: (_) => 'not json',
        write: (_, _) async {},
        post: (_) async => throw const SocketException('offline'),
      );
      late BuildContext context;
      await tester.pumpWidget(MaterialApp(home: Builder(builder: (c) {
        context = c;
        return const SizedBox();
      })));
      final done = gate.ask(context, _id);
      await tester.pumpAndSettle();
      await tester.tap(_sheet);
      await tester.pumpAndSettle();
      expect(await done, PermissionOutcome.denied);
      expect(tester.takeException(), isNull);
    });
  });

  group('the card on a screen', () {
    testWidgets('offers once, and Not now takes it away for good', (tester) async {
      final w = _World();
      Widget card() => PermissionCard(gate: w.gate, id: _id, otherwise: const Text('nothing to offer'));
      await w.pump(tester, card());
      await tester.pumpAndSettle();
      expect(_card, findsOneWidget);
      expect(w.phone.asks, 0);
      await tester.tap(find.byKey(const Key('permission-card-not-now')));
      await tester.pumpAndSettle();
      expect(_card, findsNothing);
      expect(find.text('nothing to offer'), findsOneWidget);

      await tester.pumpWidget(const SizedBox());
      await w.pump(tester, card());
      await tester.pumpAndSettle();
      expect(_card, findsNothing);
    });

    testWidgets('Enable goes to the phone without a second explanation', (tester) async {
      final w = _World();
      await w.pump(tester, PermissionCard(gate: w.gate, id: _id));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('permission-card-enable')));
      await tester.pumpAndSettle();
      expect(_sheet, findsNothing);
      expect(w.phone.asks, 1);
      expect(_card, findsNothing);
    });

    testWidgets('looks again when the app comes back', (tester) async {
      final w = _World();
      await w.pump(tester, PermissionCard(gate: w.gate, id: _id));
      await tester.pumpAndSettle();
      expect(_card, findsOneWidget);
      w.phone.now = DeviceState.granted;
      for (final s in [AppLifecycleState.inactive, AppLifecycleState.hidden, AppLifecycleState.paused,
        AppLifecycleState.hidden, AppLifecycleState.inactive, AppLifecycleState.resumed]) {
        tester.binding.handleAppLifecycleStateChanged(s);
      }
      await tester.pumpAndSettle();
      expect(_card, findsNothing);
    });
  });

  group('all four apps', () {
    const apps = ['customer', 'vendor', 'rider', 'manager'];
    const registries = {
      'customer': customerPrivacy, 'vendor': vendorPrivacy, 'rider': riderPrivacy, 'manager': managerPrivacy,
    };

    Iterable<File> dart(String dir) =>
        Directory(dir).listSync(recursive: true).whereType<File>().where((f) => f.path.endsWith('.dart'));

    test('nothing but device.dart asks the phone, and nothing sends a location to OneSignal', () {
      final asks = RegExp(r'\brequestPermission\(|\bpromptForPushNotifications|\bPermission\.\w+\.request|requestTemporaryFullAccuracy');
      final found = <String>[
        for (final app in apps)
          for (final f in dart('../$app/lib'))
            if (asks.hasMatch(f.readAsStringSync())) f.path,
        for (final f in dart('third_party/deligro_privacy/lib'))
          if (asks.hasMatch(f.readAsStringSync())) f.uri.pathSegments.last,
      ];
      expect(found, ['device.dart']);
      expect(
        File('third_party/deligro_privacy/lib/src/device.dart').readAsStringSync(),
        contains('OneSignal.Location.setShared(false)'),
      );
      for (final app in apps) {
        for (final f in dart('../$app/lib')) {
          final code = f.readAsStringSync();
          expect(code, isNot(contains('OneSignal.initialize')), reason: f.path);
          expect(code, isNot(contains('setShared(true)')), reason: f.path);
        }
      }
    });

    test('each manifest asks only for what its registry explains, and nothing it promises not to', () {
      final entry = RegExp(r'<uses-permission[^>]*android:name="([^"]+)"[^>]*>');
      const plumbing = {
        'android.permission.INTERNET', 'android.permission.VIBRATE', 'android.permission.WAKE_LOCK',
        'android.permission.ACCESS_NETWORK_STATE',
      };
      for (final app in apps) {
        final manifest = File('../$app/android/app/src/main/AndroidManifest.xml').readAsStringSync();
        final asked = {
          for (final m in entry.allMatches(manifest))
            if (!m[0]!.contains('tools:node="remove"')) m[1]!,
        };
        final explained = {for (final p in registries[app]!.permissions) ...p.android};
        expect(asked.difference(explained).difference(plumbing), isEmpty, reason: app);
        expect(asked.intersection({for (final n in neverRequested) ...n.android}), isEmpty, reason: app);
      }
    });
  });
}
