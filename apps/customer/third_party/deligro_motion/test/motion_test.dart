import 'package:deligro_motion/deligro_motion.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

Map<String, dynamic> palette([String accent = '#C2185B']) => {
      'accent': accent,
      'accentSoft': '#FDE7F0',
      'accentInk': '#8E1244',
      'onAccent': '#FFFFFF',
      'bannerFrom': '#4A148C',
      'bannerTo': '#880E4F',
      'onBanner': '#FFFFFF',
    };

Map<String, dynamic> festival({String motion = 'snow', String motif = 'star', String title = 'Happy New Year'}) => {
      'id': 'f1',
      'key': 'new-year',
      'name': 'New Year',
      'startsAt': '2026-12-30T18:30:00Z',
      'endsAt': '2027-01-02T18:29:59Z',
      'greeting': {'title': title, 'subtitle': 'Good food to start 2027'},
      'motion': motion,
      'motif': motif,
      'intensity': 'calm',
      'light': palette(),
      'dark': palette('#F48FB1'),
    };

Widget host(Widget child, {bool still = false, double textScale = 1}) => MaterialApp(
      home: MediaQuery(
        data: MediaQueryData(size: const Size(360, 640), disableAnimations: still, textScaler: TextScaler.linear(textScale)),
        child: Scaffold(body: child),
      ),
    );

void main() {
  setUp(FestivalLayer.resetPlayed);

  group('reading the answer', () {
    test('a full festival', () {
      final f = Festival.tryParse(festival())!;
      expect(f.title, 'Happy New Year');
      expect(f.motion, FestivalMotion.snow);
      expect(f.light.accent, const Color(0xFFC2185B));
      expect(f.palette(Brightness.dark).accent, const Color(0xFFF48FB1));
    });

    test('a motion or motif this version does not know is left out', () {
      final f = Festival.tryParse(festival(motion: 'fireworks', motif: 'elephant'))!;
      expect(f.motion, FestivalMotion.none);
      expect(f.motif, FestivalMotif.none);
    });

    test('a bad colour, date or shape is no festival', () {
      expect(Festival.tryParse(festival()..['light'] = palette('red')), isNull);
      expect(Festival.tryParse(festival()..['light'] = (palette()..remove('onAccent'))), isNull);
      expect(Festival.tryParse(festival()..['endsAt'] = 'soon'), isNull);
      expect(Festival.tryParse('x'), isNull);
      expect(Festival.tryParse(null), isNull);
    });
  });

  group('the store', () {
    final during = DateTime.utc(2027, 1, 1);
    final after = DateTime.utc(2027, 1, 5);

    test('keeps the answer and starts from it next time', () async {
      String? saved;
      final s = FestivalStore(
        fetch: () async => {'festival': festival()},
        readCache: () => saved,
        writeCache: (v) => saved = v,
        now: () => during,
      );
      expect(s.value, isNull);
      await s.refresh();
      expect(s.value?.id, 'f1');
      final next = FestivalStore(
        fetch: () async => throw Exception('offline'),
        readCache: () => saved,
        writeCache: (v) => saved = v,
        now: () => during,
      );
      expect(next.value?.id, 'f1');
      await next.refresh();
      expect(next.value?.id, 'f1', reason: 'offline keeps the last answer');
    });

    test('an ended festival is dropped even with no connection', () async {
      String? saved;
      var now = during;
      final s = FestivalStore(
        fetch: () async => {'festival': festival()},
        readCache: () => saved,
        writeCache: (v) => saved = v,
        now: () => now,
      );
      await s.refresh();
      now = after;
      final offline = FestivalStore(
        fetch: () async => throw Exception('offline'),
        readCache: () => saved,
        writeCache: (_) {},
        now: () => now,
      );
      expect(offline.value, isNull);
    });

    test('stopped on the server clears it here', () async {
      String? saved;
      Map<String, dynamic> answer = {'festival': festival()};
      final s = FestivalStore(fetch: () async => answer, readCache: () => saved, writeCache: (v) => saved = v, now: () => during);
      await s.refresh();
      answer = {'festival': null};
      await s.refresh();
      expect(s.value, isNull);
      expect(saved, isNull);
    });

    test('damaged storage and a strange body are ignored; the same answer does not notify', () async {
      final broken = FestivalStore(
        fetch: () async => {'error': 'nope'},
        readCache: () => '{not json',
        writeCache: (_) => fail('must not write'),
        now: () => during,
      );
      expect(broken.value, isNull);
      await broken.refresh();
      expect(broken.value, isNull);

      final s = FestivalStore(fetch: () async => {'festival': festival()}, readCache: () => null, writeCache: (_) {}, now: () => during);
      var calls = 0;
      s.addListener(() => calls++);
      await s.refresh();
      await s.refresh();
      expect(calls, 1);
    });
  });

  group('the animation', () {
    for (final m in FestivalMotion.values.where((m) => m != FestivalMotion.none)) {
      testWidgets('${m.name} plays, lets taps through, and goes away', (tester) async {
        var taps = 0;
        await tester.pumpWidget(host(FestivalLayer(
          festival: Festival.tryParse(festival(motion: m.name)),
          child: Center(child: TextButton(onPressed: () => taps++, child: const Text('Order'))),
        )));
        await tester.pump(const Duration(seconds: 2));
        expect(find.byKey(const Key('festival-layer')), findsOneWidget);
        await tester.tap(find.text('Order'));
        expect(taps, 1);
        await tester.pump(const Duration(seconds: 7));
        await tester.pump();
        expect(find.byKey(const Key('festival-layer')), findsNothing);
        expect(tester.takeException(), isNull);
      });
    }

    testWidgets('never plays with reduced motion', (tester) async {
      await tester.pumpWidget(host(FestivalLayer(festival: Festival.tryParse(festival()), child: const SizedBox()), still: true));
      await tester.pump(const Duration(seconds: 1));
      expect(find.byKey(const Key('festival-layer')), findsNothing);
    });

    testWidgets('plays once per start', (tester) async {
      final f = Festival.tryParse(festival());
      await tester.pumpWidget(host(FestivalLayer(key: const Key('a'), festival: f, child: const SizedBox())));
      await tester.pumpAndSettle();
      await tester.pumpWidget(host(FestivalLayer(key: const Key('b'), festival: f, child: const SizedBox())));
      await tester.pump(const Duration(milliseconds: 500));
      expect(find.byKey(const Key('festival-layer')), findsNothing);
    });
  });

  group('the greeting', () {
    for (final motif in FestivalMotif.values) {
      testWidgets('${motif.name} fits a small phone with large text', (tester) async {
        final f = Festival.tryParse(festival(motif: motif.name, title: 'A very long greeting of forty characters'))!;
        await tester.pumpWidget(host(
          SizedBox(width: 320, child: Column(children: [FestivalBanner(f, onClose: () {}), FestivalBanner(f, compact: true)])),
          textScale: 1.6,
        ));
        expect(tester.takeException(), isNull);
      });
    }
  });

  group('the motion kit', () {
    testWidgets('FadeRise is tappable at once and ends fully visible', (tester) async {
      var taps = 0;
      await tester.pumpWidget(host(Column(children: [
        for (var i = 0; i < 10; i++)
          FadeRise(index: i, child: TextButton(onPressed: () => taps++, child: Text('row $i'))),
      ])));
      await tester.tap(find.text('row 3'));
      expect(taps, 1);
      await tester.pumpAndSettle();
      for (final f in tester.widgetList<FadeTransition>(find.descendant(of: find.byType(FadeRise), matching: find.byType(FadeTransition)))) {
        expect(f.opacity.value, 1);
      }
    });

    testWidgets('PressScale leaves the tap to its child, and is still with reduced motion', (tester) async {
      var taps = 0;
      Widget w(bool still) => host(PressScale(child: TextButton(onPressed: () => taps++, child: const Text('Go'))), still: still);
      await tester.pumpWidget(w(false));
      final g = await tester.startGesture(tester.getCenter(find.text('Go')));
      await tester.pump(const Duration(milliseconds: 200));
      expect(tester.widget<AnimatedScale>(find.byType(AnimatedScale)).scale, .97);
      await g.up();
      await tester.pumpAndSettle();
      expect(taps, 1);
      await tester.pumpWidget(w(true));
      expect(find.byType(AnimatedScale), findsNothing);
    });

    testWidgets('SwapFade ends on the new child only', (tester) async {
      await tester.pumpWidget(host(const SwapFade(value: 1, child: Text('1'))));
      await tester.pumpWidget(host(const SwapFade(value: 2, child: Text('2'))));
      await tester.pumpAndSettle();
      expect(find.text('1'), findsNothing);
      expect(find.text('2'), findsOneWidget);
    });
  });
}
