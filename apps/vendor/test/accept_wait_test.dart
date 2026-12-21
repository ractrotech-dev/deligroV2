import 'package:deligro_partner/core/api.dart';
import 'package:deligro_partner/features/orders/accept_wait.dart';
import 'package:deligro_partner/features/orders/incoming_order.dart';
import 'package:deligro_partner/models/order.dart';
import 'package:deligro_partner/state/orders.dart';
import 'package:deligro_partner/state/session.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:mocktail/mocktail.dart';

import 'support/fakes.dart';

const _a = 'aa11aa11-0000-0000-0000-000000000001';

/// A new order placed [ago] before [at].
VendorOrder _placed(DateTime at, Duration ago) =>
    VendorOrder.fromJson({...fakeOrderJson(_a), 'createdAt': at.subtract(ago).toUtc().toIso8601String()});

void main() {
  setUpAll(() => GoogleFonts.config.allowRuntimeFetching = false);

  group('acceptSecondsLeft', () {
    final now = DateTime.utc(2026, 12, 21, 12);
    test('counts down the 20-second cancel window from the order time', () {
      expect(acceptSecondsLeft(now.subtract(const Duration(seconds: 5)), now), 15);
      expect(acceptSecondsLeft(now.subtract(const Duration(milliseconds: 19500)), now), 1);
      expect(acceptSecondsLeft(now.subtract(const Duration(seconds: 20)), now), 0);
      expect(acceptSecondsLeft(now.subtract(const Duration(minutes: 3)), now), 0);
    });
    test('a phone clock running behind never holds Accept past the window', () {
      expect(acceptSecondsLeft(now.add(const Duration(minutes: 2)), now), 20);
    });
    test("the server's hold wins when it is later", () {
      final old = now.subtract(const Duration(minutes: 1));
      expect(acceptSecondsLeft(old, now, holdUntil: now.add(const Duration(seconds: 7))), 7);
      expect(acceptSecondsLeft(old, now, holdUntil: now.subtract(const Duration(seconds: 1))), 0);
    });
    test('acceptHoldFrom reads only a 409 accept_too_early', () {
      final e = ApiException(409, 'accept_too_early', body: {'secondsLeft': 9});
      expect(acceptHoldFrom(e, now), now.add(const Duration(seconds: 9)));
      expect(acceptHoldFrom(ApiException(409, 'invalid_transition'), now), isNull);
      expect(acceptHoldFrom(StateError('x'), now), isNull);
    });
    test('label', () {
      expect(acceptLabel(12), 'Accept in 12s');
      expect(acceptLabel(0), 'Accept');
    });
  });

  group('new-order popup', () {
    late MockOrdersRepo repo;
    late DateTime clock;

    setUp(() {
      repo = MockOrdersRepo();
      clock = DateTime.now();
    });

    Future<void> open(WidgetTester t) async {
      await pumpPartner(
        t,
        child: Consumer(
          builder: (context, ref, _) {
            ref.watch(boardProvider);
            ref.watch(vendorMeProvider);
            return Scaffold(
              body: Builder(
                builder: (ctx) => TextButton(
                  onPressed: () => showDialog<IncomingOutcome>(
                    context: ctx,
                    builder: (_) => const IncomingOrderDialog(orderId: _a),
                  ),
                  child: const Text('open'),
                ),
              ),
            );
          },
        ),
        overrides: [...ordersOverrides(repo), acceptClockProvider.overrideWithValue(() => clock)],
      );
      await t.tap(find.text('open'));
      await t.pump(const Duration(milliseconds: 400));
    }

    FilledButton acceptButton(WidgetTester t, String label) =>
        t.widget<FilledButton>(find.ancestor(of: find.text(label), matching: find.byWidgetPredicate((w) => w is FilledButton)).first);

    testPartner('Accept counts down the cancel window and opens when it ends; Reject stays open', (t) async {
      when(repo.board).thenAnswer((_) async => [_placed(clock, const Duration(seconds: 5))]);
      await open(t);

      expect(find.text('Accept in 15s'), findsOneWidget);
      expect(acceptButton(t, 'Accept in 15s').onPressed, isNull);
      expect(acceptButton(t, 'Reject').onPressed, isNotNull);

      clock = clock.add(const Duration(seconds: 6));
      await t.pump(const Duration(seconds: 1));
      expect(find.text('Accept in 9s'), findsOneWidget);

      clock = clock.add(const Duration(seconds: 9));
      await t.pump(const Duration(seconds: 1));
      expect(find.text('Accept'), findsOneWidget);
      expect(acceptButton(t, 'Accept').onPressed, isNotNull);
    });

    testPartner('a 409 accept_too_early keeps the card, shows the server sentence and holds Accept', (t) async {
      when(repo.board).thenAnswer((_) async => [_placed(clock, const Duration(minutes: 1))]);
      when(() => repo.accept(_a, prepMinutes: any(named: 'prepMinutes'))).thenThrow(
        ApiException(
          409,
          'accept_too_early',
          message: 'The customer can still cancel for 7 more seconds. Accept after that.',
          body: {'error': 'accept_too_early', 'secondsLeft': 7},
        ),
      );
      await open(t);

      await t.tap(find.text('Accept'));
      for (var i = 0; i < 4; i++) {
        await t.pump(const Duration(milliseconds: 300));
      }
      await t.tap(find.text('15 min'));
      await t.pump();
      await t.tap(find.text('Accept · ready in 15 min'));
      for (var i = 0; i < 4; i++) {
        await t.pump(const Duration(milliseconds: 300));
      }

      expect(find.text('NEW ORDER'), findsOneWidget);
      expect(find.text('The customer can still cancel for 7 more seconds. Accept after that.'), findsOneWidget);
      expect(find.text('Accept in 7s'), findsOneWidget);
      expect(acceptButton(t, 'Accept in 7s').onPressed, isNull);

      clock = clock.add(const Duration(seconds: 7));
      await t.pump(const Duration(seconds: 1));
      expect(find.text('Accept'), findsOneWidget);
      expect(acceptButton(t, 'Accept').onPressed, isNotNull);
    });
  });
}
