import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/api.dart';
import '../../core/format.dart';
import '../../models/outcome.dart';
import '../../models/payment_request.dart';
import '../../models/settlement.dart';
import '../../state/finance.dart';
import '../../state/payments.dart';
import '../../state/providers.dart';
import '../../state/session.dart';
import '../../theme/app_theme.dart';
import '../../widgets/async_view.dart';
import '../../widgets/fit.dart';
import '../orders/order_labels.dart' show StatusText;
import '../orders/reason_dialog.dart';
import '../payments/payment_labels.dart';
import 'finance_list.dart';
import 'settlements_screen.dart' show settlementStatusColor;

/// One settlement: the figures, its approval request, corrections and lines.
class SettlementDetailScreen extends StatelessWidget {
  const SettlementDetailScreen({super.key, required this.settlementId});
  final String settlementId;

  @override
  Widget build(BuildContext context) => Scaffold(
        backgroundColor: context.colors.bg,
        appBar: AppBar(title: const OneLine('Settlement'), backgroundColor: context.colors.bg),
        body: SettlementDetailBody(settlementId: settlementId),
      );
}

class SettlementDetailBody extends ConsumerWidget {
  const SettlementDetailBody({super.key, required this.settlementId});
  final String settlementId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final value = ref.watch(settlementDetailProvider(settlementId));
    return AsyncView(
      value: value,
      onRetry: () => ref.invalidate(settlementDetailProvider(settlementId)),
      builder: (d) => RefreshIndicator(
        onRefresh: () => ref.refresh(settlementDetailProvider(settlementId).future),
        child: _Detail(detail: d),
      ),
    );
  }
}

class _Detail extends StatelessWidget {
  const _Detail({required this.detail});
  final SettlementDetail detail;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final s = detail.settlement;
    final r = detail.request;
    Widget fact(String label, String value, {bool strong = false}) => Padding(
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 5),
          child: Row(children: [
            Expanded(child: Text(label, style: TextStyle(color: c.muted, fontSize: 13.5))),
            Text(value, style: dataStyle(context, size: strong ? 17 : 14, weight: strong ? FontWeight.w800 : FontWeight.w600)),
          ]),
        );
    return ListView(
      physics: const AlwaysScrollableScrollPhysics(),
      padding: const EdgeInsets.only(bottom: 32),
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 2),
          child: Text(s.vendor.name, style: TextStyle(fontSize: 20, fontWeight: FontWeight.w800, color: c.ink)),
        ),
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 16),
          child: Text(
            [
              s.kind == SettlementKind.instant ? 'One order' : periodDays(s.periodStart, s.periodEnd),
              if (s.zone != null) s.zone!.name,
            ].join(' · '),
            style: TextStyle(color: c.muted),
          ),
        ),
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 6, 16, 4),
          child: StatusText(s.statusLabel, color: settlementStatusColor(c, s), size: 14),
        ),
        if (detail.stale)
          Container(
            margin: const EdgeInsets.fromLTRB(16, 6, 16, 6),
            padding: const EdgeInsets.all(10),
            decoration: BoxDecoration(color: c.dealSoft, borderRadius: BorderRadius.circular(radiusBlock)),
            child: Text(
              'The amount changed since this draft was made. Approving rebuilds it'
              '${detail.freshNetPayable == null ? '' : ' at ${rupeesSigned(detail.freshNetPayable!)}'}.',
              style: TextStyle(color: c.deal, fontWeight: FontWeight.w600),
            ),
          ),
        const GroupLabel('Money'),
        fact('Net payable', rupeesSigned(s.netPayable), strong: true),
        fact('Food value', rupees(s.foodGross)),
        fact('Platform commission', rupees(s.commission)),
        fact('GST on commission', rupees(s.commissionGst)),
        fact('Other charges', rupees(s.otherCharges)),
        fact('Old refunds recovered', rupees(s.refundsRecovered)),
        fact('Orders', count(s.orders)),
        if (s.paymentRef != null)
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 16),
            child: ReferenceText(s.paymentRef!, copyKey: Key('copy-ref-detail-${s.id}'), prefix: 'Transaction reference '),
          ),
        if (s.paidAt != null)
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 2),
            child: Text('Paid ${placedAt(s.paidAt)}${s.paidBy == null ? '' : ' by ${s.paidBy!.name}'}',
                style: TextStyle(color: c.muted, fontSize: 13)),
          ),
        if (s.createdBy != null)
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 2),
            child: Text('Made by ${s.createdBy!.name} · ${placedAt(s.createdAt)}', style: TextStyle(color: c.muted, fontSize: 13)),
          ),
        if (s.status == SettlementStatus.paid) _ReversalAction(settlementId: s.id),
        if (r != null) ...[
          const GroupLabel('Approval'),
          _RequestBlock(request: r),
        ],
        if (detail.corrections.isNotEmpty) ...[
          const GroupLabel('Corrections'),
          for (final x in detail.corrections) _CorrectionRow(correction: x),
        ],
        GroupLabel('Orders (${detail.lines.length})'),
        if (detail.lines.isEmpty) const EmptyLine('No orders in this settlement.'),
        for (final l in detail.lines) _LineRow(line: l),
      ],
    );
  }
}

/// What a refusal of a reversal request means, in words.
String reversalRefusalText(Refused<Object?> r) => switch (r.code) {
      'not_paid' => 'Only a paid settlement can be reversed. Pull down to see the latest.',
      'duplicate_pending' => 'A reversal of this settlement is already waiting for approval.',
      'reason_required' => 'Say why, in at least 3 characters.',
      _ => paymentRefusalText(r),
    };

/// Asks for a paid settlement to be reversed, behind the permission the route
/// checks. It only asks: nothing changes until a different person approves it.
class _ReversalAction extends ConsumerStatefulWidget {
  const _ReversalAction({required this.settlementId});
  final String settlementId;

  @override
  ConsumerState<_ReversalAction> createState() => _ReversalActionState();
}

class _ReversalActionState extends ConsumerState<_ReversalAction> {
  bool _busy = false;

  Future<void> _ask() async {
    final reason = await showReasonDialog(
      context,
      title: 'Ask to reverse this payment?',
      message: 'Use this when the transfer did not reach the shop. Nothing changes until a different person approves it.',
      quickPicks: const ['Bank returned the transfer', 'Wrong account details', 'Shop did not receive it'],
      hint: 'Why?',
      submitLabel: 'Ask to reverse',
      maxLength: 500,
    );
    if (reason == null || !mounted) return;
    await _send(SettlementReversal(reason: reason));
  }

  Future<void> _send(SettlementReversal request) async {
    setState(() => _busy = true);
    final Outcome<PaymentRequest> out;
    try {
      out = await ref.read(financeRepoProvider).requestSettlementReversal(widget.settlementId, request);
    } on ApiException catch (e) {
      if (e.unauthorized) {
        await handleUnauthorized(ref, e);
        return;
      }
      if (!mounted) return;
      setState(() => _busy = false);
      ScaffoldMessenger.of(context)
        ..hideCurrentSnackBar()
        ..showSnackBar(SnackBar(
          content: Text(e.friendly),
          action: SnackBarAction(label: 'Retry', onPressed: () => _send(request)),
        ));
      return;
    }
    if (!mounted) return;
    setState(() => _busy = false);
    switch (out) {
      case Applied():
        ref.invalidate(settlementDetailProvider(widget.settlementId));
        ref.invalidate(paymentListProvider);
        showSnack(context, 'Reversal requested. A different person has to approve it.');
      case Refused():
        showSnack(context, reversalRefusalText(out));
    }
  }

  @override
  Widget build(BuildContext context) {
    final me = ref.watch(managerMeProvider).value;
    if (!(me?.can('manager.finance.initiate_payment') ?? false)) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 8, 16, 4),
      child: Align(
        alignment: Alignment.centerLeft,
        child: OutlinedButton(
          key: const Key('settlement-reverse'),
          style: OutlinedButton.styleFrom(foregroundColor: context.colors.deal),
          onPressed: _busy ? null : _ask,
          child: Text(_busy ? 'Sending…' : 'Ask to reverse this payment'),
        ),
      ),
    );
  }
}

class _RequestBlock extends StatelessWidget {
  const _RequestBlock({required this.request});
  final PaymentRequest request;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final r = request;
    return FinanceRow(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          StatusText(r.status.label, color: paymentStatusColor(c, r.status)),
          Text('Asked by ${r.requestedBy?.name ?? 'someone'} · ${placedAt(r.requestedAt)} · ${r.method.label}',
              style: TextStyle(fontSize: 12.5, color: c.muted)),
          if (r.decidedBy != null)
            Text('${r.status.label} by ${r.decidedBy!.name} · ${placedAt(r.decidedAt)}',
                style: TextStyle(fontSize: 12.5, color: c.ink)),
          if (r.selfApproved)
            Text('Self-approved by admin', style: TextStyle(fontSize: 12.5, color: c.amberText, fontWeight: FontWeight.w700)),
          if (r.pending)
            Align(
              alignment: Alignment.centerLeft,
              child: TextButton(
                onPressed: () => context.push('/more/approvals?id=${r.id}'),
                child: Text(r.canDecide ? 'Open in Approvals to decide' : 'Open in Approvals'),
              ),
            ),
        ],
      ),
    );
  }
}

class _CorrectionRow extends StatelessWidget {
  const _CorrectionRow({required this.correction});
  final SettlementCorrection correction;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final x = correction;
    final text = switch (x.status) {
      CorrectionStatus.outstanding => 'Correction outstanding ${rupees(x.amount)}',
      CorrectionStatus.applied => 'Correction of ${rupees(x.amount)} recovered in a later settlement',
      CorrectionStatus.voided => 'Correction of ${rupees(x.amount)} voided',
      CorrectionStatus.unknown => 'Correction of ${rupees(x.amount)}',
    };
    return FinanceRow(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(text,
            style: TextStyle(
                fontWeight: FontWeight.w700,
                color: x.status == CorrectionStatus.outstanding ? c.amberText : c.ink,
                fontSize: 13.5)),
        Text(['Order ${x.orderCode}', ?x.reason].join(' · '), style: TextStyle(fontSize: 12.5, color: c.muted)),
      ]),
    );
  }
}

class _LineRow extends StatelessWidget {
  const _LineRow({required this.line});
  final SettlementLine line;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final l = line;
    return FinanceRow(
      onTap: () => context.push('/orders/${l.orderId}'),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Expanded(child: Text(l.orderCode, style: dataStyle(context, size: 14, weight: FontWeight.w700))),
          Text(rupeesSigned(l.contribution),
              style: dataStyle(context, size: 14, weight: FontWeight.w800).copyWith(color: l.contribution < 0 ? c.deal : c.ink)),
        ]),
        Text(
          [
            switch (l.paymentMethod) { 'cod' => 'Cash', 'online' => 'Online', _ => 'Payment unknown' },
            'total ${rupees(l.orderTotal)}',
            'food ${rupees(l.foodGross)}',
            'commission ${rupees(l.commission + l.commissionGst)}',
            if (l.refundRecovered > 0) 'old refund ${rupees(l.refundRecovered)}',
          ].join(' · '),
          style: TextStyle(fontSize: 12, color: c.muted),
        ),
      ]),
    );
  }
}
