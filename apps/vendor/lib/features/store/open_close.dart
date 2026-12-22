import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:intl/intl.dart';

import '../../models/store.dart';
import '../../state/session.dart';
import '../../state/store.dart';
import '../../theme/app_theme.dart';
import '../../widgets/form_bits.dart';

/// Opening and closing the shop, shared by the switch in Home's header and the
/// Store screen.

/// What customers see now, in a sentence.
String statusWords(StoreInfo s) {
  final until = s.closedUntil == null ? '' : DateFormat('h:mm a').format(s.closedUntil!);
  return switch (s.status) {
    'open' => 'Open · taking orders',
    'temporarily_closed' => 'Closed until $until',
    'holiday' => 'Closed today · holiday',
    'weekly_off' => 'Closed today · weekly off',
    'outside_hours' => 'Closed now · opens ${clock12(s.openingTime)}',
    _ => 'Closed · not taking orders',
  };
}

/// Minutes from [now] until the shop's opening time next comes round, by the
/// Indian clock the hours are kept in. Null without fixed hours.
int? minutesToNextOpening(StoreInfo s, DateTime now) {
  final open = s.openingTime;
  if (open == null || s.closingTime == null || open == s.closingTime) return null;
  final parts = open.split(':');
  final at = int.parse(parts[0]) * 60 + int.parse(parts[1]);
  final ist = now.toUtc().add(const Duration(hours: 5, minutes: 30));
  final left = (at - (ist.hour * 60 + ist.minute)) % 1440;
  return left == 0 ? 1440 : left;
}

Future<void> setShopOpen(BuildContext context, WidgetRef ref, bool open, {int? forMinutes}) async {
  final ok = await runWrite(context, ref, () async {
    final s = await ref.read(storeRepoProvider).setOpen(open, closeForMinutes: forMinutes);
    ref.read(storeProvider.notifier).adopt(s);
  });
  // The shop switcher reads the open flag from /me.
  if (ok) ref.read(vendorMeProvider.notifier).refresh(force: true);
}

/// Asks for how long, then closes. With opening hours the first choice is
/// "until we next open", so nobody has to remember to switch it on again.
Future<void> closeShop(BuildContext context, WidgetRef ref, StoreInfo store) async {
  final toOpening = store.scheduleSupported ? minutesToNextOpening(store, DateTime.now()) : null;
  final choice = await showModalBottomSheet<int>(
    context: context,
    showDragHandle: true,
    isScrollControlled: true,
    builder: (sheet) => SafeArea(
      child: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const Padding(
              padding: EdgeInsets.fromLTRB(24, 0, 24, 8),
              child: Text('Close the shop', style: TextStyle(fontSize: 18, fontWeight: FontWeight.w800)),
            ),
            if (toOpening != null)
              ListTile(
                leading: const Icon(Icons.wb_sunny_outlined),
                title: Text('Until opening time, ${clock12(store.openingTime)}'),
                subtitle: const Text('Opens again by itself'),
                // The server takes 5 minutes to a day.
                onTap: () => Navigator.pop(sheet, toOpening < 5 ? 5 : toOpening),
              ),
            if (store.scheduleSupported)
              for (final (m, text) in const [
                (30, 'For 30 minutes'),
                (60, 'For 1 hour'),
                (120, 'For 2 hours'),
                (240, 'For 4 hours'),
              ])
                ListTile(
                  leading: const Icon(Icons.timer_outlined),
                  title: Text(text),
                  subtitle: const Text('Opens again by itself'),
                  onTap: () => Navigator.pop(sheet, m),
                ),
            ListTile(
              leading: const Icon(Icons.do_not_disturb_on_outlined),
              title: const Text('Until I open it again'),
              onTap: () => Navigator.pop(sheet, 0),
            ),
            const SizedBox(height: 8),
          ],
        ),
      ),
    ),
  );
  if (choice == null || !context.mounted) return;
  await setShopOpen(context, ref, false, forMinutes: choice == 0 ? null : choice);
}

/// The open/closed switch in Home's header, beside the bell. It shows what
/// customers see: on while the shop takes orders, off by the owner, the clock, a
/// weekly off or a holiday. Nothing until the store has loaded, so it never
/// shows a state it does not know.
class ShopOpenSwitch extends ConsumerStatefulWidget {
  const ShopOpenSwitch({super.key});

  @override
  ConsumerState<ShopOpenSwitch> createState() => _ShopOpenSwitchState();
}

class _ShopOpenSwitchState extends ConsumerState<ShopOpenSwitch> {
  bool _busy = false;

  Future<void> _tap(StoreState state) async {
    final s = state.store;
    void say(String text, {bool hours = false}) => ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(text),
        action: hours ? SnackBarAction(label: 'Change', onPressed: () => context.push('/more/store')) : null,
      ),
    );
    if (!state.canOpenClose) return say('Deligro controls when this shop opens and closes.');
    if (!s.approved) return say('Deligro has switched your shop off. Contact Deligro to switch it on.');
    // On, but the clock or the calendar keeps it shut: the switch can't change that.
    if (!s.takingOrders && s.isOpen && s.closedUntil == null) return say(statusWords(s), hours: true);

    setState(() => _busy = true);
    if (s.takingOrders) {
      await closeShop(context, ref, s);
    } else {
      await setShopOpen(context, ref, true);
      final now = mounted ? ref.read(storeProvider).value?.store : null;
      // Switched on outside its hours: say when it really opens.
      if (now != null && now.isOpen && !now.takingOrders) say(statusWords(now), hours: true);
    }
    if (mounted) setState(() => _busy = false);
  }

  @override
  Widget build(BuildContext context) {
    final state = ref.watch(storeProvider).value;
    if (state == null) return const SizedBox(width: 60, height: 48);
    final c = context.colors;
    return Semantics(
      label: state.store.takingOrders ? 'Shop open. Close the shop' : 'Shop closed. Open the shop',
      child: SizedBox(
        key: const Key('shop-open-switch'),
        width: 60,
        height: 48,
        child: Switch(
          value: state.store.takingOrders,
          onChanged: _busy ? null : (_) => _tap(state),
          activeThumbColor: c.onGreen,
          activeTrackColor: c.green,
        ),
      ),
    );
  }
}
