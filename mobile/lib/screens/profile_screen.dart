import 'package:flutter/material.dart';
import 'package:otopiyasa/screens/admin_screen.dart';
import 'package:otopiyasa/screens/devices_screen.dart';
import 'package:otopiyasa/screens/radar_screen.dart';
import 'package:otopiyasa/services/api_service.dart';
import 'package:otopiyasa/services/update_service.dart';
import 'package:otopiyasa/theme/app_theme.dart';
import 'package:otopiyasa/widgets/avatar_picker_sheet.dart';
import 'package:otopiyasa/widgets/section_card.dart';
import 'package:otopiyasa/widgets/user_avatar.dart';

/// PROFİL — hesap bilgisi, şifre değiştirme, e-posta, işletme başvurusu.
///
/// Kayıtlı aramalar (fiyat alarmı) radara taşındı (bkz. radar_screen.dart); burada yalnızca bağlantısı var.
class ProfileScreen extends StatefulWidget {
  const ProfileScreen({super.key});

  @override
  State<ProfileScreen> createState() => _ProfileScreenState();
}

class _ProfileScreenState extends State<ProfileScreen> {
  final _api = ApiService();
  final _current = TextEditingController();
  final _next = TextEditingController();
  final _businessName = TextEditingController();
  final _businessPhone = TextEditingController();
  final _newEmail = TextEditingController();
  final _emailCode = TextEditingController();

  bool _busy = false;
  bool _businessBusy = false;
  bool _emailBusy = false;

  /// idle | awaiting-current | awaiting-new
  String _emailStage = 'idle';
  String? _emailMessage;

  @override
  void initState() {
    super.initState();
    // businessStatus login anında gelmemiş olabilir — profil açılışında tazele.
    _api.me().then((user) {
      if (user != null && mounted) setState(() => _api.currentUser = user);
    });
  }

  @override
  void dispose() {
    for (final c in [
      _current,
      _next,
      _businessName,
      _businessPhone,
      _newEmail,
      _emailCode,
    ]) {
      c.dispose();
    }
    super.dispose();
  }

  void _toast(String message) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(message)));
  }

  Future<void> _editAvatar() async {
    final result = await showModalBottomSheet<String>(
      context: context,
      useSafeArea: true,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (_) => const AvatarPickerSheet(),
    );
    if (result != null && mounted) {
      setState(() {});
      _toast(result);
    }
  }

  Future<void> _changePassword() async {
    if (_current.text.isEmpty || _next.text.isEmpty) {
      _toast('İki alanı da doldur');
      return;
    }
    setState(() => _busy = true);
    try {
      await _api.changePassword(
        currentPassword: _current.text,
        newPassword: _next.text,
      );
      _current.clear();
      _next.clear();
      _toast('Şifren güncellendi');
    } catch (e) {
      // Sunucu şifre politikasını da burada bildiriyor (8+ karakter, büyük/küçük…)
      _toast(e.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _requestBusiness() async {
    final name = _businessName.text.trim();
    final phone = _businessPhone.text.trim();
    if (name.length < 2) {
      _toast('Firma adı gir');
      return;
    }
    setState(() => _businessBusy = true);
    try {
      await _api.requestBusiness(businessName: name, businessPhone: phone);
      _businessName.clear();
      _businessPhone.clear();
      _toast('Başvurun alındı, onaylanınca haber vereceğiz.');
      setState(() {});
    } catch (e) {
      _toast(e.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => _businessBusy = false);
    }
  }

  Future<void> _startEmailChange() async {
    final newEmail = _newEmail.text.trim();
    if (newEmail.isEmpty) {
      _toast('Yeni e-posta adresini gir');
      return;
    }
    setState(() => _emailBusy = true);
    try {
      final res = await _api.startEmailChange(newEmail);
      setState(() {
        _emailStage = 'awaiting-current';
        _emailMessage = res['message']?.toString();
      });
    } catch (e) {
      _toast(e.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => _emailBusy = false);
    }
  }

  Future<void> _verifyCurrentCode() async {
    final code = _emailCode.text.trim();
    if (code.isEmpty) return;
    setState(() => _emailBusy = true);
    try {
      final res = await _api.verifyCurrentEmailCode(code);
      _emailCode.clear();
      setState(() {
        _emailStage = 'awaiting-new';
        _emailMessage = res['message']?.toString();
      });
    } catch (e) {
      _toast(e.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => _emailBusy = false);
    }
  }

  Future<void> _verifyNewCode() async {
    final code = _emailCode.text.trim();
    if (code.isEmpty) return;
    setState(() => _emailBusy = true);
    try {
      await _api.verifyNewEmailCode(code);
      _emailCode.clear();
      _newEmail.clear();
      setState(() {
        _emailStage = 'idle';
        _emailMessage = null;
      });
      _toast('E-posta adresin güncellendi');
    } catch (e) {
      _toast(e.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => _emailBusy = false);
    }
  }

  Future<void> _cancelEmailChange() async {
    await _api.cancelEmailChange().catchError((_) {});
    _emailCode.clear();
    if (mounted) {
      setState(() {
        _emailStage = 'idle';
        _emailMessage = null;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final user = _api.currentUser;
    final c = AppColors.of(context);

    return Scaffold(
      appBar: AppBar(title: const Text('Profil')),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(16, 8, 16, 28),
        children: [
          _identityCard(user),
          if (_api.isAdmin) ...[
            const SizedBox(height: 12),
            Card(
              color: c.accentText.withValues(alpha: 0.08),
              child: ListTile(
                contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 4),
                leading: Icon(Icons.admin_panel_settings_outlined, color: c.accentText),
                title: Text('Yönetim paneli', style: TextStyle(fontWeight: FontWeight.w700, color: c.accentText)),
                subtitle: Text('Günlük özet, ziyaretler, veri motoru ve talepler', style: TextStyle(fontSize: 12.5, color: c.muted)),
                trailing: Icon(Icons.chevron_right, color: c.accentText),
                onTap: () => Navigator.of(context).push(
                  MaterialPageRoute(builder: (_) => const AdminScreen()),
                ),
              ),
            ),
          ],
          const SizedBox(height: 12),
          Card(
            child: Column(
              children: [
                _linkTile(Icons.devices_outlined, 'Cihazlarım', 'Giriş yapılmış cihazlar; tanımadığını kapat', () => const DevicesScreen()),
                Divider(height: 1, indent: 52, color: c.border),
                _linkTile(Icons.radar, 'Radar ve fiyat alarmları', 'Aradığın araç ilana düşünce bildirim al', () => const RadarScreen()),
              ],
            ),
          ),
          const SizedBox(height: 14),
          SectionCard(
            icon: Icons.lock_outline,
            title: 'Şifre değiştir',
            subtitle: 'En az 8 karakter; büyük harf, küçük harf, rakam ve özel karakter içermeli.',
            children: [
              TextField(
                controller: _current,
                obscureText: true,
                decoration: const InputDecoration(labelText: 'Mevcut şifre'),
              ),
              const SizedBox(height: 10),
              TextField(
                controller: _next,
                obscureText: true,
                decoration: const InputDecoration(labelText: 'Yeni şifre'),
              ),
              const SizedBox(height: 14),
              FilledButton(
                onPressed: _busy ? null : _changePassword,
                child: const Text('Şifreyi güncelle'),
              ),
            ],
          ),
          _emailChangeSection(),
          _businessSection(),
          _appVersionSection(),
        ],
      ),
    );
  }

  /// Ad, e-posta ve profil resmi. E-posta tek satıra sığmazsa harf ortasından bölünmez, küçülür.
  Widget _identityCard(Map<String, dynamic>? user) {
    final c = AppColors.of(context);
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Row(
          children: [
            GestureDetector(
              onTap: _editAvatar,
              child: UserAvatar(name: user?['name']?.toString() ?? '', avatar: user?['avatar'] as Map?, size: 60),
            ),
            const SizedBox(width: 14),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Wrap(
                    spacing: 8,
                    runSpacing: 4,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    children: [
                      Text(user?['name']?.toString() ?? 'Hesabım', style: AppText.display(size: 18)),
                      if (_api.isAdmin)
                        Container(
                          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                          decoration: BoxDecoration(
                            color: c.accentText.withValues(alpha: 0.14),
                            borderRadius: BorderRadius.circular(10),
                          ),
                          child: Text('YÖNETİCİ', style: TextStyle(fontSize: 10, fontWeight: FontWeight.bold, color: c.accentText)),
                        ),
                    ],
                  ),
                  const SizedBox(height: 2),
                  FittedBox(
                    fit: BoxFit.scaleDown,
                    alignment: Alignment.centerLeft,
                    child: Text(user?['email']?.toString() ?? '', style: TextStyle(fontSize: 13, color: c.muted)),
                  ),
                  const SizedBox(height: 6),
                  GestureDetector(
                    onTap: _editAvatar,
                    child: Text(
                      'Profil resmini düzenle',
                      style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600, color: c.accentText),
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _linkTile(IconData icon, String title, String subtitle, Widget Function() page) {
    final c = AppColors.of(context);
    return ListTile(
      contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 2),
      leading: Icon(icon),
      title: Text(title, style: const TextStyle(fontWeight: FontWeight.w600)),
      subtitle: Text(subtitle, style: TextStyle(fontSize: 12.5, color: c.muted)),
      trailing: Icon(Icons.chevron_right, color: c.faint),
      onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => page())),
    );
  }

  Widget _emailChangeSection() {
    final currentEmail = _api.currentUser?['email']?.toString() ?? '';
    final c = AppColors.of(context);
    return SectionCard(
      icon: Icons.mail_outline,
      title: 'E-posta değiştir',
      subtitle: 'Telefon doğrulaması olmadığı için önce mevcut, sonra yeni adresine kod göndeririz.',
      children: [
        if (_emailStage == 'idle') ...[
          Text('Mevcut adres', style: TextStyle(fontSize: 12, color: c.muted)),
          FittedBox(
            fit: BoxFit.scaleDown,
            alignment: Alignment.centerLeft,
            child: Text(currentEmail, style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600)),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _newEmail,
            keyboardType: TextInputType.emailAddress,
            decoration: const InputDecoration(labelText: 'Yeni e-posta'),
          ),
          const SizedBox(height: 14),
          OutlinedButton(
            onPressed: _emailBusy ? null : _startEmailChange,
            child: Text(_emailBusy ? 'Gönderiliyor…' : 'Kod gönder'),
          ),
        ] else ...[
          if (_emailMessage != null) ...[
            Text(_emailMessage!, style: const TextStyle(fontSize: 12.5, height: 1.4)),
            const SizedBox(height: 12),
          ],
          TextField(
            controller: _emailCode,
            keyboardType: TextInputType.number,
            decoration: const InputDecoration(labelText: 'Doğrulama kodu'),
          ),
          const SizedBox(height: 14),
          Row(
            children: [
              Expanded(
                child: FilledButton(
                  onPressed: _emailBusy
                      ? null
                      : (_emailStage == 'awaiting-current' ? _verifyCurrentCode : _verifyNewCode),
                  child: Text(_emailBusy ? 'Bekle…' : 'Doğrula'),
                ),
              ),
              const SizedBox(width: 8),
              TextButton(
                onPressed: _emailBusy ? null : _cancelEmailChange,
                child: const Text('Vazgeç'),
              ),
            ],
          ),
        ],
      ],
    );
  }

  Widget _statusNote(String text, Color color) => Container(
        width: double.infinity,
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(
          color: color.withValues(alpha: 0.10),
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: color.withValues(alpha: 0.3)),
        ),
        child: Text(text, style: const TextStyle(fontSize: 13, height: 1.4)),
      );

  Widget _businessSection() {
    final user = _api.currentUser;
    final c = AppColors.of(context);
    final status = user?['businessStatus']?.toString() ?? 'none';
    final businessName = user?['businessName']?.toString() ?? '';
    final rejectionReason = user?['businessRejectionReason']?.toString() ?? '';

    return SectionCard(
      icon: Icons.storefront_outlined,
      title: 'İşletme hesabı',
      children: [
        if (status == 'approved')
          _statusNote('İşletme hesabın onaylı: $businessName', c.cheap)
        else if (status == 'pending')
          _statusNote('Başvurun inceleniyor.', c.accentText)
        else ...[
          if (status == 'rejected' && rejectionReason.isNotEmpty) ...[
            _statusNote('Reddedildi: $rejectionReason', c.pricey),
            const SizedBox(height: 12),
          ],
          TextField(
            controller: _businessName,
            decoration: const InputDecoration(labelText: 'Firma adı'),
          ),
          const SizedBox(height: 10),
          TextField(
            controller: _businessPhone,
            keyboardType: TextInputType.phone,
            decoration: const InputDecoration(labelText: 'İşletme telefonu'),
          ),
          const SizedBox(height: 14),
          OutlinedButton(
            onPressed: _businessBusy ? null : _requestBusiness,
            child: Text(_businessBusy ? 'Gönderiliyor…' : 'İşletme hesabı için başvur'),
          ),
        ],
      ],
    );
  }

  Widget _appVersionSection() {
    return SectionCard(
      icon: Icons.system_update_outlined,
      title: 'Uygulama sürümü',
      children: [
        FutureBuilder(
          future: UpdateService.packageInfo(),
          builder: (context, snapshot) => Text(
            snapshot.hasData
                ? 'OtoPiyasa Mobil ${snapshot.data!.version} (derleme ${snapshot.data!.buildNumber})'
                : 'OtoPiyasa Mobil',
            style: TextStyle(fontSize: 13, color: AppColors.of(context).muted),
          ),
        ),
        const SizedBox(height: 12),
        OutlinedButton.icon(
          onPressed: () => UpdateService.checkUpdate(context, manual: true),
          icon: const Icon(Icons.refresh_rounded, size: 18),
          label: const Text('Güncellemeleri denetle'),
        ),
      ],
    );
  }
}
