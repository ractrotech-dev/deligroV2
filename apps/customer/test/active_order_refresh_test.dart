import 'package:deligro_customer/data/order_repository.dart';
import 'package:deligro_customer/models/order.dart';
import 'package:deligro_customer/state/providers.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

/// The order strip on Home keeps itself up to date: it said "Sent to
/// restaurant" while the rider stood at the door.

Order _order(String status) => Order.fromRow({
      'id': '11111111-2222-3333-4444-555555555555',
      'status': status,
      'created_at': '2026-12-23T08:00:00Z',
      'subtotal': 220,
      'delivery_fee': 20,
      'taxes': 11,
      'discount': 0,
      'total': 251,
      'payment_method': 'cod',
      'restaurants': {'name': 'Sonna Da Dhaba'},
      'order_items': const [],
    });

class _Orders implements OrderRepository {
  String status = 'placed';
  bool offline = false;
  int reads = 0;

  @override
  Future<Order?> activeOrder() async {
    reads++;
    if (offline) throw Exception('no connection');
    return status == 'delivered' ? null : _order(status);
  }

  @override
  dynamic noSuchMethod(Invocation i) => throw UnimplementedError('${i.memberName}');
}

Future<void> _open(WidgetTester tester, _Orders repo) async {
  await tester.pumpWidget(ProviderScope(
    retry: (_, _) => null,
    overrides: [
      userIdProvider.overrideWithValue('u1'),
      orderRepoProvider.overrideWithValue(repo),
    ],
    child: MaterialApp(
      home: Consumer(
        builder: (_, ref, _) => Text(ref.watch(activeOrderProvider).value?.status.name ?? 'none'),
      ),
    ),
  ));
  await tester.pump();
}

void main() {
  testWidgets('moves on by itself, and stops asking once the order is done', (tester) async {
    final repo = _Orders();
    await _open(tester, repo);
    expect(find.text(_order('placed').status.name), findsOneWidget);

    repo.status = 'on_the_way';
    await tester.pump(activeOrderRefresh);
    await tester.pump();
    expect(find.text(_order('on_the_way').status.name), findsOneWidget);

    repo.status = 'delivered';
    await tester.pump(activeOrderRefresh);
    await tester.pump();
    expect(find.text('none'), findsOneWidget);

    final reads = repo.reads;
    await tester.pump(activeOrderRefresh * 4);
    expect(repo.reads, reads);
  });

  testWidgets('keeps the last answer when the connection drops, then catches up', (tester) async {
    final repo = _Orders();
    await _open(tester, repo);
    repo.offline = true;
    await tester.pump(activeOrderRefresh);
    await tester.pump();
    expect(find.text(_order('placed').status.name), findsOneWidget);

    repo
      ..offline = false
      ..status = 'on_the_way';
    await tester.pump(activeOrderRefresh);
    await tester.pump();
    expect(find.text(_order('on_the_way').status.name), findsOneWidget);
  });

  testWidgets('asks nothing while the app is in the background', (tester) async {
    final repo = _Orders();
    await _open(tester, repo);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
    final reads = repo.reads;
    await tester.pump(activeOrderRefresh * 3);
    expect(repo.reads, reads);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await tester.pump(activeOrderRefresh);
    await tester.pump();
    expect(repo.reads, greaterThan(reads));
  });
}
