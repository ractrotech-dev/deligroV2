import 'dart:io';

import 'package:deligro_motion/deligro_motion.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'motion_test.dart' show festival, host;

Festival make({String key = 'new-year', String title = 'Happy New Year'}) =>
    Festival.tryParse(festival(title: title)..['key'] = key)!;

double contrast(Color a, Color b) {
  final x = a.computeLuminance(), y = b.computeLuminance();
  return ((x > y ? x : y) + .05) / ((x > y ? y : x) + .05);
}

/// Midnight in India.
DateTime india(int y, int m, int d) => DateTime.utc(y, m, d).subtract(const Duration(hours: 5, minutes: 30));

void main() {
  group('the scenes', () {
    test('every festival of the Developer panel has its own drawing', () {
      final catalog = File('../../../../src/lib/festival/catalog.ts').readAsStringSync();
      final keys = RegExp(r'^    key: "([a-z-]+)"', multiLine: true).allMatches(catalog).map((m) => m[1]!).toSet();
      expect(keys.length, greaterThan(15));
      expect(TownScene.keys.toSet(), {...keys, 'custom'});
      for (final k in TownScene.keys) {
        expect(File('assets/town/$k.webp').existsSync() && File('assets/town/${k}_glow.webp').existsSync(), isTrue, reason: k);
      }
    });

    test('the words can be read on every part of every sky', () {
      for (final k in TownScene.keys) {
        final s = TownScene.of(make(key: k), Brightness.light);
        for (var t = 0.0; t <= 1; t += .1) {
          expect(contrast(s.ink, Color.lerp(s.sky.first, s.sky.last, t)!), greaterThanOrEqualTo(4.5), reason: '$k at $t');
        }
      }
    });

    test('one made by hand, or not known here, takes the colours chosen for it', () {
      for (final k in ['custom', 'teeja', '']) {
        final f = make(key: k);
        final s = TownScene.of(f, Brightness.dark);
        expect(s.key, 'custom');
        expect(s.sky, [f.dark.bannerFrom, f.dark.bannerTo]);
        expect(s.ink, f.dark.onBanner);
      }
    });
  });

  group('the header', () {
    Widget header(Festival f, {bool play = true, bool still = false, double textScale = 1, double width = 360, VoidCallback? onClose}) =>
        host(
          SingleChildScrollView(child: SizedBox(width: width, child: TownHeader(f, play: play, onClose: onClose ?? () {}))),
          still: still,
          textScale: textScale,
        );

    for (final (width, scale) in [(320.0, 1.6), (320.0, 2.0), (412.0, 1.0), (800.0, 1.3)]) {
      testWidgets('fits ${width.toInt()} wide at text size $scale', (tester) async {
        for (final k in ['new-year', 'monsoon', 'custom']) {
          await tester.pumpWidget(header(make(key: k, title: 'A very long greeting of forty characters'), width: width, textScale: scale));
          expect(tester.takeException(), isNull);
          expect(tester.getSize(find.byType(TownHeader)).height, lessThan(360));
        }
        await tester.pumpAndSettle();
      });
    }

    testWidgets('moves once, then rests; not before it may', (tester) async {
      await tester.pumpWidget(header(make(), play: false));
      expect(tester.hasRunningAnimations, isFalse);
      await tester.pumpWidget(header(make()));
      await tester.pump(const Duration(seconds: 1));
      expect(tester.hasRunningAnimations, isTrue);
      await tester.pump(const Duration(seconds: 15));
      await tester.pump();
      expect(tester.hasRunningAnimations, isFalse);
    });

    testWidgets('stands still with reduced motion, with everything in place', (tester) async {
      await tester.pumpWidget(header(make(), still: true));
      expect(tester.hasRunningAnimations, isFalse);
      expect(find.text('2027'), findsOneWidget);
      expect(tester.widget<FadeTransition>(find.descendant(of: find.byType(TownHeader), matching: find.byType(FadeTransition))).opacity.value, 1);
    });

    testWidgets('can be closed', (tester) async {
      var closed = 0;
      await tester.pumpWidget(header(make(), onClose: () => closed++));
      await tester.tap(find.byTooltip('Close greeting'));
      expect(closed, 1);
      await tester.pumpAndSettle();
    });
  });

  testWidgets('the strip fits a small phone with large text, and never moves', (tester) async {
    for (final k in TownScene.keys) {
      await tester.pumpWidget(host(
        SizedBox(width: 288, child: Column(children: [FestivalBanner(make(key: k, title: 'A very long greeting of forty characters'))])),
        textScale: 1.6,
      ));
      expect(tester.takeException(), isNull);
      expect(tester.hasRunningAnimations, isFalse);
    }
  });

  group('the built-in days', () {
    test('India time, first and last day included', () {
      expect(builtInFestival(india(2026, 12, 23).subtract(const Duration(seconds: 1))), isNull);
      expect(builtInFestival(india(2026, 12, 23))?.key, 'christmas');
      expect(builtInFestival(india(2026, 12, 27).subtract(const Duration(seconds: 1)))?.key, 'christmas');
      expect(builtInFestival(india(2026, 12, 27)), isNull);
      expect(builtInFestival(india(2026, 12, 31))?.key, 'new-year');
      expect(builtInFestival(india(2027, 1, 2))?.key, 'new-year');
      expect(builtInFestival(india(2027, 1, 3)), isNull);
      expect(builtInFestival(india(2027, 1, 14))?.key, 'makar-sankranti');
      expect(builtInFestival(india(2027, 1, 26))?.key, 'republic-day');
      expect(builtInFestival(india(2027, 8, 15))?.key, 'independence-day');
      expect(builtInFestival(india(2027, 6, 1)), isNull);
    });

    test('are used until the website has answered once, and never after', () async {
      addTearDown(() => FestivalStore.calendar = (_) => null);
      FestivalStore.calendar = builtInFestival;
      String? saved;
      Map<String, dynamic>? answer;
      FestivalStore open() => FestivalStore(
            fetch: () async => answer ?? (throw Exception('404')),
            readCache: () => saved,
            writeCache: (v) => saved = v,
            now: () => india(2027, 1, 1),
          );
      final s = open();
      expect(s.value?.key, 'new-year');
      await s.refresh();
      expect(s.value?.key, 'new-year', reason: 'no such page yet');
      expect(saved, isNull);
      answer = {'festival': null};
      await s.refresh();
      expect(s.value, isNull, reason: 'Stop now');
      expect(open().value, isNull, reason: 'also on the next start');
    });
  });
}
