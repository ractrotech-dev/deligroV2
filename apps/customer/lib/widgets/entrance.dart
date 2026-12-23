import 'package:deligro_motion/deligro_motion.dart';
import 'package:flutter/scheduler.dart';
import 'package:flutter/widgets.dart';

/// Wraps a lazy list so that its first items come in one after another, once.
///
/// A lazy list drops items that scroll away and builds them again on the way
/// back, so a [FadeRise] on each item would play every time. Only items built
/// while the list itself is new are given one; after that they simply appear.
class Entrance extends StatefulWidget {
  const Entrance({super.key, required this.child});
  final Widget child;

  @override
  State<Entrance> createState() => _EntranceState();
}

class _EntranceState extends State<Entrance> {
  static const _new = Duration(milliseconds: 300);
  final _born = SchedulerBinding.instance.currentFrameTimeStamp;

  bool get isNew => SchedulerBinding.instance.currentFrameTimeStamp - _born < _new;

  @override
  Widget build(BuildContext context) => widget.child;
}

/// One item of a list inside an [Entrance].
class EntranceItem extends StatefulWidget {
  const EntranceItem({super.key, required this.index, required this.child});
  final int index;
  final Widget child;

  @override
  State<EntranceItem> createState() => _EntranceItemState();
}

class _EntranceItemState extends State<EntranceItem> {
  late final bool _enters = context.findAncestorStateOfType<_EntranceState>()?.isNew ?? false;

  @override
  Widget build(BuildContext context) => _enters ? FadeRise(index: widget.index, child: widget.child) : widget.child;
}
