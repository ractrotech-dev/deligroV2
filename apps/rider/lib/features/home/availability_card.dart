import 'dart:async';

import 'package:deligro_motion/deligro_motion.dart' show SwapFade;
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:intl/intl.dart';

import '../../core/location_service.dart';
import '../../state/availability.dart';
import '../../state/providers.dart';
import '../../theme/app_theme.dart';
import '../onboarding/location_disclosure_screen.dart';
import 'availability_actions.dart';

/// The online switch in Home's header, beside the bell: the switch alone, no
/// words. The app puts riders online by itself (rider_shell), so it is rarely
/// touched. What needs words shows in [AvailabilityCard].
class AvailabilityToggle extends ConsumerStatefulWidget {
  const AvailabilityToggle({super.key});

  @override
  ConsumerState<AvailabilityToggle> createState() => _AvailabilityToggleState();
}

class _AvailabilityToggleState extends ConsumerState<AvailabilityToggle>
    with AvailabilityActions<AvailabilityToggle> {
  @override
  Widget build(BuildContext context) {
    final online = ref.watch(availabilityProvider.select((a) => a.isOnline));
    return AvailabilitySwitch(
      online: online,
      busy: busy,
      onChanged: () => run(online ? goOffline : goOnline),
    );
  }
}

/// What the switch alone cannot say, under Home's header and only when there is
/// something to say: a break (the app cannot start one, but the website can)
/// and its Resume button, no position yet, or why
/// location is not working. Otherwise it takes no space, but stays in the tree:
/// it restarts location sharing when the rider comes back from phone settings.
class AvailabilityCard extends ConsumerStatefulWidget {
  const AvailabilityCard({super.key});

  @override
  ConsumerState<AvailabilityCard> createState() => _AvailabilityCardState();
}

class _AvailabilityCardState extends ConsumerState<AvailabilityCard>
    with WidgetsBindingObserver, AvailabilityActions<AvailabilityCard> {
  Timer? _tick;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    // Follows the clock: a break running out, a fix going stale.
    _tick = Timer.periodic(const Duration(seconds: 30), (_) {
      if (mounted) setState(() {});
    });
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _tick?.cancel();
    super.dispose();
  }

  /// Back from the phone's settings: an online rider who was told their
  /// location is off gets sharing started again if they fixed it.
  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state != AppLifecycleState.resumed) return;
    if (ref.read(locationGateProvider) == null) return;
    if (!ref.read(availabilityProvider).isOnline) return;
    _resumeSharing();
  }

  Future<void> _resumeSharing({bool prompt = false}) {
    final onDelivery = ref.read(currentMeProvider)?.activeDeliveryId != null;
    return ref
        .read(locationServiceProvider)
        .resume(activeDelivery: onDelivery, prompt: prompt);
  }

  /// The notice's button when the disclosure was never accepted on this phone
  /// (an online rider who signed in here): read it, then start sharing.
  Future<void> _reviewDisclosure() async {
    final accepted = await context.push<bool>(locationDisclosurePath);
    if (accepted != true || !mounted) return;
    if (ref.read(availabilityProvider).isOnline) {
      await _resumeSharing(prompt: true);
    } else {
      await run(goOnline);
    }
  }

  @override
  Widget build(BuildContext context) {
    final a = ref.watch(availabilityProvider);
    // Keeps the location service listening to the rider's status.
    ref.watch(locationServiceProvider);
    final phase = phaseOf(a, DateTime.now());
    final c = context.colors;
    final issue = ref.watch(locationGateProvider);
    final onBreak = phase == RiderPhase.onBreak;
    // With an issue the notice below already says why there is no position.
    final waiting = phase == RiderPhase.stale && issue == null;
    if (!onBreak && !waiting && issue == null) return const SizedBox.shrink();

    return Padding(
      padding: const EdgeInsets.only(top: 16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (onBreak || waiting)
            Container(
              padding: const EdgeInsets.fromLTRB(14, 6, 10, 6),
              decoration: BoxDecoration(
                color: c.surface,
                borderRadius: BorderRadius.circular(radiusBlock),
                border: Border.all(color: c.line),
              ),
              child: Row(
                children: [
                  Container(
                    width: 10,
                    height: 10,
                    decoration: BoxDecoration(color: c.accent, shape: BoxShape.circle),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Padding(
                      padding: const EdgeInsets.symmetric(vertical: 6),
                      child: Semantics(
                        key: const Key('phase-chip'),
                        liveRegion: true,
                        child: SwapFade(
                          value: phase,
                          alignment: Alignment.centerLeft,
                          child: Text(
                            onBreak ? _breakText(a.breakUntil) : 'Waiting for location',
                            style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w700),
                          ),
                        ),
                      ),
                    ),
                  ),
                  if (onBreak)
                    OutlinedButton(
                      key: const Key('resume-button'),
                      onPressed: busy ? null : () => run(ref.read(availabilityProvider.notifier).resume),
                      style: OutlinedButton.styleFrom(
                        minimumSize: const Size(48, 48),
                        padding: const EdgeInsets.symmetric(horizontal: 12),
                      ),
                      child: const Text('Resume'),
                    ),
                ],
              ),
            ),
          if (issue != null) ...[
            if (onBreak) const SizedBox(height: 12),
            _LocationNotice(
              gate: issue,
              online: a.isOnline,
              onReview: _reviewDisclosure,
            ),
          ],
        ],
      ),
    );
  }
}

String _breakText(DateTime? until) {
  // Never a date: "until I resume" is stored as a break ending in year 9999.
  if (isUntilResumed(until)) return 'On break · Until you resume';
  final t = until == null ? '' : DateFormat('h:mm a').format(until.toLocal()).toLowerCase();
  return 'On break until $t';
}

/// Why the rider cannot go online yet (or, online, why no position is going
/// out), and the one button that fixes it.
class _LocationNotice extends ConsumerWidget {
  const _LocationNotice({
    required this.gate,
    required this.online,
    required this.onReview,
  });

  final LocationGate gate;
  final bool online;
  final VoidCallback onReview;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = context.colors;
    final location = ref.read(locationServiceProvider);
    final off = gate == LocationGate.serviceOff;
    final review = gate == LocationGate.needsDisclosure;
    final message = switch (gate) {
      LocationGate.serviceOff =>
        online
            ? 'Location is switched off on your phone, so Deligro ops cannot see you. Switch it on.'
            : 'Location is switched off on your phone. Switch it on to go online.',
      LocationGate.needsDisclosure =>
        'Read how Deligro uses your location, then continue.',
      _ => 'Deligro needs your location to send you orders.',
    };
    return Container(
      key: const Key('location-notice'),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: c.accentSoft,
        borderRadius: BorderRadius.circular(radiusBlock),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Icon(Icons.location_off_rounded, color: c.accentInk, size: 22),
              const SizedBox(width: 10),
              Expanded(
                child: Semantics(
                  liveRegion: true,
                  child: Text(
                    message,
                    style: TextStyle(
                      color: c.accentInk,
                      fontSize: 15,
                      fontWeight: FontWeight.w700,
                      height: 1.35,
                    ),
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 10),
          OutlinedButton(
            key: Key(
              review
                  ? 'review-disclosure'
                  : off
                  ? 'turn-on-location'
                  : 'open-settings',
            ),
            onPressed: () => review
                ? onReview()
                : off
                ? location.openLocationSettings()
                : location.openAppSettings(),
            child: Text(
              review
                  ? 'Review'
                  : off
                  ? 'Turn on location'
                  : 'Open settings',
            ),
          ),
        ],
      ),
    );
  }
}

/// The small on/off switch, with a spinner in its place while an answer is on
/// its way.
class AvailabilitySwitch extends StatelessWidget {
  const AvailabilitySwitch({
    super.key,
    required this.online,
    required this.busy,
    required this.onChanged,
  });

  final bool online;
  final bool busy;
  final VoidCallback onChanged;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return Semantics(
      label: online ? 'Go offline' : 'Go online',
      child: SizedBox(
        key: const Key('availability-switch'),
        width: 60,
        height: 48,
        child: SwapFade(
          value: busy,
          child: busy
              ? Center(
                  child: SizedBox(
                    width: 20,
                    height: 20,
                    child: CircularProgressIndicator(strokeWidth: 2.5, color: c.green),
                  ),
                )
              : Switch(
                  value: online,
                  onChanged: (_) => onChanged(),
                  activeThumbColor: c.onGreen,
                  activeTrackColor: c.green,
                  // Off must read as a switch too: the default is the line
                  // colour on a pale track, hardly there in sunlight.
                  inactiveThumbColor: c.surface,
                  inactiveTrackColor: c.muted,
                  trackOutlineColor: WidgetStatePropertyAll(online ? c.green : c.muted),
                ),
        ),
      ),
    );
  }
}
