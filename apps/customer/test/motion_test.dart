import 'package:deligro_customer/state/cart.dart';
import 'package:deligro_customer/state/prefs.dart';
import 'package:deligro_customer/theme/app_theme.dart';
import 'package:deligro_customer/widgets/cart_widgets.dart';
import 'package:deligro_customer/widgets/common.dart';
import 'package:deligro_customer/widgets/entrance.dart';
import 'package:deligro_motion/deligro_motion.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:shared_preferences/shared_preferences.dart';

Widget _app(Widget child, {bool still = false}) => MaterialApp(
      theme: buildTheme(Brightness.light),
      builder: (context, c) => MediaQuery(data: MediaQuery.of(context).copyWith(disableAnimations: still), child: c!),
      home: Scaffold(body: child),
    );

void main() {
  setUpAll(() => GoogleFonts.config.allowRuntimeFetching = false);

  Widget list({bool still = false}) => _app(
        still: still,
        Entrance(
          child: ListView.builder(
            itemExtent: 200,
            itemCount: 40,
            itemBuilder: (_, i) => EntranceItem(index: i, child: Text('row $i')),
          ),
        ),
      );

  testWidgets('a list comes in once: scrolling on and back is still', (tester) async {
    await tester.pumpWidget(list());
    expect(find.byType(FadeRise), findsWidgets);
    await tester.pump(const Duration(seconds: 1));

    await tester.drag(find.byType(ListView), const Offset(0, -3000));
    await tester.pump();
    expect(find.text('row 0'), findsNothing);
    expect(find.byType(FadeRise), findsNothing);
    await tester.drag(find.byType(ListView), const Offset(0, 3000));
    await tester.pump();
    expect(find.text('row 0'), findsOneWidget);
    expect(find.byType(FadeRise), findsNothing);
  });

  testWidgets('with less motion a list is simply there', (tester) async {
    await tester.pumpWidget(list(still: true));
    expect(find.descendant(of: find.byType(FadeRise), matching: find.byType(FadeTransition)), findsNothing);
  });

  testWidgets('Add and the stepper have room for a thumb and never wait', (tester) async {
    var qty = 0;
    await tester.pumpWidget(_app(StatefulBuilder(
      builder: (context, set) => Center(
        child: QtyStepper(qty: qty, compact: true, onAdd: () => set(() => qty++), onRemove: () => set(() => qty--)),
      ),
    )));
    expect(tester.getSize(find.byType(QtyStepper)).height, greaterThanOrEqualTo(44));
    await tester.tap(find.text('Add'));
    await tester.pump();
    expect(find.text('1'), findsOneWidget);

    for (final label in ['Remove one', 'Add one']) {
      final size = tester.getSize(find.bySemanticsLabel(label));
      expect(size.width, greaterThanOrEqualTo(44), reason: label);
      expect(size.height, greaterThanOrEqualTo(44), reason: label);
    }
    // Three taps faster than any animation: all three count.
    for (var i = 0; i < 3; i++) {
      await tester.tap(find.bySemanticsLabel('Add one'));
      await tester.pump(const Duration(milliseconds: 10));
    }
    expect(qty, 4);
    await tester.pump(const Duration(milliseconds: 400));
    expect(find.text('4'), findsOneWidget);
    expect(find.text('3'), findsNothing);
  });

  testWidgets('content that was waited for fades in; content already here does not', (tester) async {
    Widget body(AsyncValue<int> v) => _app(AsyncBody<int>(value: v, onRetry: () {}, builder: (n) => Text('n $n')));
    await tester.pumpWidget(body(const AsyncData(1)));
    expect(find.byType(FadeRise), findsNothing);
    await tester.pumpWidget(const SizedBox());
    await tester.pumpWidget(body(const AsyncLoading()));
    await tester.pumpWidget(body(const AsyncData(2)));
    expect(find.byType(FadeRise), findsOneWidget);
    expect(find.text('n 2'), findsOneWidget);
    await tester.pump(const Duration(seconds: 1));
  });

  testWidgets('a changing price never shows a number that was not real', (tester) async {
    final seen = <String>{};
    Future<void> look() async {
      for (final t in tester.widgetList<Text>(find.textContaining('₹'))) {
        seen.add(t.data!);
      }
      await tester.pump(const Duration(milliseconds: 40));
    }

    await tester.pumpWidget(_app(const BillRow('Total', '₹413', bold: true)));
    await look();
    await tester.pumpWidget(_app(const BillRow('Total', '₹353', bold: true)));
    for (var i = 0; i < 10; i++) {
      await look();
    }
    expect(seen, {'₹413', '₹353'});
    expect(find.text('₹413'), findsNothing);
  });

  testWidgets('the basket bar opens, says the new total and closes', (tester) async {
    SharedPreferences.setMockInitialValues({
      'deligro-cart': '{"slug":"s","restaurantName":"Spice Hub","lines":['
          '{"itemId":"e1","name":"Chicken Biryani","price":190,"qty":2,"veg":false}]}',
    });
    final prefs = await SharedPreferences.getInstance();
    await tester.pumpWidget(ProviderScope(
      overrides: [prefsProvider.overrideWithValue(prefs)],
      child: _app(const Align(alignment: Alignment.bottomCenter, child: CartBar())),
    ));
    final cart = ProviderScope.containerOf(tester.element(find.byType(CartBar))).read(cartProvider.notifier);
    expect(find.text('2 items · ₹380'), findsOneWidget);
    cart.increment('e1');
    await tester.pump();
    expect(find.text('3 items · ₹570'), findsOneWidget);
    await tester.pump(const Duration(milliseconds: 400));
    expect(find.text('2 items · ₹380'), findsNothing);
    cart.clear();
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 400));
    expect(find.text('View basket'), findsNothing);
    expect(tester.getSize(find.byType(CartBar)).height, 0);
  });
}
