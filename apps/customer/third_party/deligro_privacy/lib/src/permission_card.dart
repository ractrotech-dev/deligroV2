import 'package:flutter/material.dart';

import 'disclosure_points.dart';
import 'gate.dart';

/// A screen that would work better with a permission says so here, once: no sheet out of
/// nowhere, and gone for good after "Not now" or a no in the phone. Takes no room when there is
/// nothing to offer.
class PermissionCard extends StatefulWidget {
  const PermissionCard({
    super.key,
    required this.gate,
    required this.id,
    this.margin = EdgeInsets.zero,
    this.otherwise = const SizedBox.shrink(),
  });

  final PermissionGate gate;
  final String id;
  final EdgeInsets margin;

  /// Shown when there is nothing to offer.
  final Widget otherwise;

  @override
  State<PermissionCard> createState() => _PermissionCardState();
}

class _PermissionCardState extends State<PermissionCard> {
  late final AppLifecycleListener _life;
  bool _show = false;
  bool _more = false;

  @override
  void initState() {
    super.initState();
    _life = AppLifecycleListener(onResume: _look);
    widget.gate.changes.addListener(_look);
    _look();
  }

  @override
  void dispose() {
    widget.gate.changes.removeListener(_look);
    _life.dispose();
    super.dispose();
  }

  Future<void> _look() async {
    final show = await widget.gate.mayOffer(widget.id);
    if (mounted && show != _show) setState(() => _show = show);
  }

  Future<void> _enable() async {
    // The card is the explanation; "Learn more" opens the rest of it right here.
    await widget.gate.ask(context, widget.id, explainedHere: true);
    await _look();
  }

  @override
  Widget build(BuildContext context) {
    if (!_show) return widget.otherwise;
    final item = widget.gate.registry.permission(widget.id);
    final scheme = Theme.of(context).colorScheme;
    return Container(
      key: Key('permission-card-${widget.id}'),
      margin: widget.margin,
      padding: const EdgeInsets.fromLTRB(16, 14, 16, 8),
      decoration: BoxDecoration(
        color: scheme.surface,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: scheme.outline),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(item.title, style: const TextStyle(fontSize: 15.5, fontWeight: FontWeight.w800)),
          const SizedBox(height: 4),
          Text(item.summary, style: TextStyle(fontSize: 13.5, height: 1.45, color: privacyMuted(context))),
          if (_more) ...[const SizedBox(height: 12), DisclosurePoints(item: item)],
          const SizedBox(height: 4),
          Wrap(
            alignment: WrapAlignment.end,
            crossAxisAlignment: WrapCrossAlignment.center,
            spacing: 4,
            children: [
              if (!_more)
                TextButton(
                  key: const Key('permission-card-more'),
                  onPressed: () => setState(() => _more = true),
                  child: const Text('Learn more'),
                ),
              TextButton(
                key: const Key('permission-card-not-now'),
                onPressed: () => widget.gate.decline(widget.id),
                child: const Text('Not now'),
              ),
              FilledButton(
                key: const Key('permission-card-enable'),
                style: FilledButton.styleFrom(minimumSize: const Size(88, 44)),
                onPressed: _enable,
                child: const Text('Enable'),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
