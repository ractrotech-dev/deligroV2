import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/ring.dart';
import '../../state/privacy.dart';
import '../../theme/app_theme.dart';

/// The phone's ring readiness, re-read whenever the app comes back to the
/// front (the manager may have just changed a setting).
class RingSetupNotifier extends AsyncNotifier<RingSetup?> {
  AppLifecycleListener? _life;

  @override
  Future<RingSetup?> build() {
    _life ??= AppLifecycleListener(onResume: () => ref.invalidateSelf());
    ref.onDispose(() {
      _life?.dispose();
      _life = null;
    });
    return ref.read(ringChannelProvider).setup();
  }
}

final ringSetupProvider = AsyncNotifierProvider.autoDispose<RingSetupNotifier, RingSetup?>(RingSetupNotifier.new);

/// Settings → Urgent alerts: each thing that can stop the ring, its state,
/// and the system screen that fixes it; plus a test ring.
class RingSetupSection extends ConsumerWidget {
  const RingSetupSection({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = context.colors;
    final setup = ref.watch(ringSetupProvider).value;
    final ch = ref.read(ringChannelProvider);
    final gate = ref.read(permissionGateProvider);

    /// Why first, then the phone's own prompt or settings screen.
    Future<void> fix(String which) async {
      if (which == 'notifications') {
        await gate.ask(context, 'manager_notifications');
      } else {
        await gate.ask(context, 'manager_ring', request: () => ch.openSettings(which));
      }
      if (context.mounted) ref.invalidate(ringSetupProvider);
    }

    if (setup == null) {
      return Padding(
        padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 8),
        child: Text('Alert settings can\'t be read on this phone.', style: TextStyle(color: c.muted)),
      );
    }

    Widget row(bool ok, String title, String how, String which) => ListTile(
      leading: Icon(ok ? Icons.check_circle_rounded : Icons.error_rounded, color: ok ? c.green : c.deal),
      title: Text(title, style: const TextStyle(fontWeight: FontWeight.w600)),
      subtitle: ok ? null : Text(how),
      trailing: ok ? null : TextButton(onPressed: () => fix(which), child: Text('Fix')),
    );

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        row(setup.notifications, 'Notifications', 'Turn on notifications so new orders and urgent alerts can ring.', 'notifications'),
        row(setup.fullScreen, 'Full-screen alerts', 'Allow it so a new order or urgent alert lights up a locked phone.', 'fullScreen'),
        row(
          setup.batteryUnrestricted,
          'Battery: unrestricted',
          'Battery saving can stop the ring. Set the app to unrestricted.',
          'battery',
        ),
        if (setup.hasAutostart)
          ListTile(
            leading: Icon(Icons.restart_alt_rounded, color: c.muted),
            title: Text('Autostart (${setup.manufacturer})', style: const TextStyle(fontWeight: FontWeight.w600)),
            subtitle: Text('Your phone has its own switch. Turn Autostart on for Deligro Manager.'),
            trailing: TextButton(onPressed: () => ch.openSettings('autostart'), child: Text('Open')),
          ),
        Padding(
          padding: const EdgeInsets.fromLTRB(20, 4, 20, 0),
          child: OutlinedButton.icon(
            onPressed: () async {
              // Stops by itself after 10 seconds, or from the notification.
              await ch.start(testRingId, title: 'Test ring', body: 'This is how new orders and urgent alerts sound.', timeoutSec: 10);
            },
            icon: const Icon(Icons.notifications_active_outlined),
            label: Text('Play a test ring'),
          ),
        ),
      ],
    );
  }
}

/// On Home when something on this phone can stop the ring.
class RingWarningBanner extends ConsumerWidget {
  const RingWarningBanner({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final setup = ref.watch(ringSetupProvider).value;
    if (setup == null || setup.ready) return const SizedBox.shrink();
    final c = context.colors;
    return Padding(
      padding: const EdgeInsets.only(top: 12),
      child: Material(
      color: c.dealSoft,
      borderRadius: BorderRadius.circular(12),
      child: InkWell(
        borderRadius: BorderRadius.circular(12),
        onTap: () => context.push('/more/settings'),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
          child: Row(
            children: [
              Icon(Icons.notifications_off_rounded, color: c.deal, size: 20),
              const SizedBox(width: 10),
              Expanded(
                child: Text(
                  'New orders and urgent alerts may not ring on this phone. Tap to fix.',
                  style: TextStyle(color: c.deal, fontWeight: FontWeight.w600, fontSize: 13),
                ),
              ),
              Icon(Icons.chevron_right_rounded, color: c.deal),
            ],
          ),
        ),
      ),
      ),
    );
  }
}
