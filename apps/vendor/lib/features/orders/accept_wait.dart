import 'dart:async';

import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/api.dart';

/// The customer may cancel an order for this long after placing it, and the
/// shop can't accept before that is over (owner's rule, 2026-12-21; RULE-BOOK
/// "Cancelling"). The server decides (platform_settings.customer_cancel_seconds,
/// default 20) and answers 409 `accept_too_early` with the exact seconds left;
/// this default only drives the countdown on the card.
const customerCancelWindow = Duration(seconds: 20);

/// The phone's clock, behind a provider so tests can move time.
final acceptClockProvider = Provider<DateTime Function()>((_) => DateTime.now);

/// Whole seconds until Accept opens: the cancel window from [createdAt], or
/// [holdUntil] (from the server's 409) if that is later. The window part never
/// counts more than [customerCancelWindow], so a phone clock that runs behind
/// can't hold Accept back longer than the rule; one that runs ahead is caught
/// by the server's 409.
int acceptSecondsLeft(DateTime createdAt, DateTime now, {DateTime? holdUntil}) {
  int left(DateTime end) {
    final ms = end.difference(now).inMilliseconds;
    return ms <= 0 ? 0 : (ms / 1000).ceil();
  }

  final window = left(createdAt.add(customerCancelWindow)).clamp(0, customerCancelWindow.inSeconds);
  final hold = holdUntil == null ? 0 : left(holdUntil);
  return window > hold ? window : hold;
}

/// When the server will take the accept, from a 409 `accept_too_early`
/// (`secondsLeft`, or the Retry-After it mirrors); null for any other error.
DateTime? acceptHoldFrom(Object error, DateTime now) {
  if (error is! ApiException || error.status != 409 || error.code != 'accept_too_early') return null;
  final s = (error.body['secondsLeft'] as num?)?.toInt() ?? 1;
  return now.add(Duration(seconds: s.clamp(1, 600)));
}

/// "Accept" once the wait is over, "Accept in 12s" until then.
String acceptLabel(int secondsLeft) => secondsLeft > 0 ? 'Accept in ${secondsLeft}s' : 'Accept';

/// Rebuilds [builder] every second while Accept is still held back, with the
/// seconds left (0 once it may be tapped).
class AcceptCountdown extends ConsumerStatefulWidget {
  const AcceptCountdown({super.key, required this.createdAt, this.holdUntil, required this.builder});

  final DateTime createdAt;
  final DateTime? holdUntil;
  final Widget Function(BuildContext context, int secondsLeft) builder;

  @override
  ConsumerState<AcceptCountdown> createState() => _AcceptCountdownState();
}

class _AcceptCountdownState extends ConsumerState<AcceptCountdown> {
  Timer? _timer;

  int get _left =>
      acceptSecondsLeft(widget.createdAt, ref.read(acceptClockProvider)(), holdUntil: widget.holdUntil);

  void _sync() {
    if (_left > 0) {
      _timer ??= Timer.periodic(const Duration(seconds: 1), (_) {
        if (!mounted) return;
        setState(() {});
        if (_left == 0) {
          _timer?.cancel();
          _timer = null;
        }
      });
    } else {
      _timer?.cancel();
      _timer = null;
    }
  }

  @override
  void initState() {
    super.initState();
    _sync();
  }

  @override
  void didUpdateWidget(AcceptCountdown old) {
    super.didUpdateWidget(old);
    if (old.createdAt != widget.createdAt || old.holdUntil != widget.holdUntil) _sync();
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => widget.builder(context, _left);
}
