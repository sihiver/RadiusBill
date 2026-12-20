import React, { useState, useEffect } from 'react';
import { apiFetch } from '../App';
import VoucherTemplateEditor from './VoucherTemplateEditor';

export default function SystemSettings({ addNotification, voucherTemplate, setVoucherTemplate, defaultTemplate }) {
  const [activeTab, setActiveTab] = useState('freeradius');
  const [editorOpen, setEditorOpen] = useState(false);

  // Form states
  const [radiusConfig, setRadiusConfig] = useState({
    host: '127.0.0.1',
    port: '1812',
    dbUser: 'radius',
    dbPass: 'radpass',
    secret: 'testing123',
    staleTimeout: '15',
    voucherExpireMode: 'cronjob',
    memberExpireMode: 'cronjob',
    cronInterval: '*/5 * * * *'
  });

  const [mikrotikConfig, setMikrotikConfig] = useState({
    host: '192.168.88.1',
    port: '8728',
    apiUser: 'admin',
    apiPass: ''
  });

  const [appPreferences, setAppPreferences] = useState({
    theme: 'system',
    language: 'id',
    autoSync: '30'
  });

  const [customMessages, setCustomMessages] = useState({
    voucherExpired: 'Maaf, Voucher Anda telah Habis/Kedaluwarsa.',
    macLocked: 'Maaf, Voucher ini sudah terkunci di perangkat lain.',
    invalidVoucher: 'Maaf, Voucher tidak ditemukan atau salah ketik.'
  });

  const [restoreFile, setRestoreFile] = useState(null);
  const [isDumping, setIsDumping] = useState(false);
  const [isRestoring, setIsRestoring] = useState(false);
  const [restoreProgress, setRestoreProgress] = useState(0);
  const [restoreStatusText, setRestoreStatusText] = useState('');
  const [restoreError, setRestoreError] = useState('');

  // Load from backend on mount
  useEffect(() => {
    apiFetch('/api/settings')
      .then(res => res.json())
      .then(json => {
        if (json.success) {
          const data = json.data;
          if (data.radius_host) {
            setRadiusConfig({
              host: data.radius_host || '127.0.0.1',
              port: data.radius_port || '5432',
              dbUser: data.radius_user || 'radius',
              dbPass: data.radius_pass || 'radpass',
              secret: data.radius_secret || 'testing123',
              staleTimeout: data.stale_session_timeout_minutes || '15',
              voucherExpireMode: data.voucher_expire_mode || 'cronjob',
              memberExpireMode: data.member_expire_mode || 'cronjob',
              cronInterval: data.voucher_expire_cron || '*/5 * * * *'
            });
          }
          if (data.mikrotik_host) {
            setMikrotikConfig({
              host: data.mikrotik_host || '192.168.88.1',
              port: data.mikrotik_port || '8728',
              apiUser: data.mikrotik_user || 'admin',
              apiPass: data.mikrotik_pass || ''
            });
          }
          setAppPreferences({
            theme: data.app_prefs_theme || 'system',
            language: data.app_prefs_lang || 'id',
            autoSync: data.auto_sync_interval || '30'
          });
          setCustomMessages({
            voucherExpired: data.msg_voucher_expired || 'Maaf, Voucher Anda telah Habis/Kedaluwarsa.',
            macLocked: data.msg_mac_locked || 'Maaf, Voucher ini sudah terkunci di perangkat lain.',
            invalidVoucher: data.msg_invalid_voucher || 'Maaf, Voucher tidak ditemukan atau salah ketik.'
          });
        }
      })
      .catch(err => console.error('Error fetching settings:', err));
  }, []);

  const handleSave = () => {
    const payload = {
      radius_host: radiusConfig.host,
      radius_port: radiusConfig.port,
      radius_user: radiusConfig.dbUser,
      radius_pass: radiusConfig.dbPass,
      radius_secret: radiusConfig.secret,
      stale_session_timeout_minutes: radiusConfig.staleTimeout,
      voucher_expire_mode: radiusConfig.voucherExpireMode,
      member_expire_mode: radiusConfig.memberExpireMode,
      voucher_expire_cron: radiusConfig.cronInterval,
      
      mikrotik_host: mikrotikConfig.host,
      mikrotik_port: mikrotikConfig.port,
      mikrotik_user: mikrotikConfig.apiUser,
      mikrotik_pass: mikrotikConfig.apiPass,
      
      app_prefs_theme: appPreferences.theme,
      app_prefs_lang: appPreferences.language,
      auto_sync_interval: appPreferences.autoSync,
      
      msg_voucher_expired: customMessages.voucherExpired,
      msg_mac_locked: customMessages.macLocked,
      msg_invalid_voucher: customMessages.invalidVoucher
    };
    
    apiFetch('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    })
    .then(res => res.json())
    .then(json => {
      if (json.success) {
        addNotification('Pengaturan sistem berhasil disimpan.', 'success');
      } else {
        addNotification('Gagal menyimpan pengaturan: ' + json.message, 'error');
      }
    })
    .catch(err => {
      addNotification('Gagal menyimpan pengaturan: ' + err.message, 'error');
    });
  };

  const handleTestConnection = (type) => {
    addNotification(`Menguji koneksi ke ${type}...`, 'info');
    
    let apiPath = '';
    let payload = {};
    if (type === 'Database FreeRADIUS') {
      apiPath = '/api/settings/test-radius';
      payload = radiusConfig;
    } else {
      apiPath = '/api/settings/test-mikrotik';
      payload = { host: mikrotikConfig.host, port: mikrotikConfig.port };
    }
    
    apiFetch(apiPath, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    })
    .then(res => res.json())
    .then(json => {
      if (json.success) {
        addNotification(json.message, 'success');
      } else {
        addNotification(json.message || 'Koneksi gagal', 'error');
      }
    })
    .catch(err => {
      addNotification(`Gagal menguji koneksi: ${err.message}`, 'error');
    });
  };

  const handleSetupIsolir = () => {
    const appIp = prompt('Masukkan IP Server Aplikasi Billing ini (IP lokal/publik yang akan diakses pengguna saat diisolir):', '192.168.1.10');
    if (!appIp) return;
    
    addNotification('Sedang menyuntikkan NAT Isolir ke MikroTik...', 'info');
    apiFetch('/api/settings/mikrotik/setup-isolir', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ app_ip: appIp })
    })
    .then(res => res.json())
    .then(json => {
      if (json.success) {
        addNotification(json.message, 'success');
      } else {
        addNotification('Gagal: ' + json.message, 'error');
      }
    })
    .catch(err => {
      addNotification(`Gagal mengatur Isolir: ${err.message}`, 'error');
    });
  };

  const handleDownloadBackup = () => {
    addNotification('Sedang mempersiapkan backup database...', 'info');
    apiFetch('/api/settings/backup')
      .then(res => {
        if (!res.ok) throw new Error('Gagal mengambil backup dari server');
        return res.blob();
      })
      .then(blob => {
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `radiusbill_backup_${new Date().toISOString().split('T')[0]}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.URL.revokeObjectURL(url);
        addNotification('Backup database berhasil diunduh.', 'success');
      })
      .catch(err => {
        addNotification('Gagal mengunduh backup: ' + err.message, 'error');
      });
  };

  const handleDownloadDumpSql = () => {
    if (isDumping) return;
    setIsDumping(true);
    addNotification('Sedang membuat full dump PostgreSQL (.sql.gz)...', 'info');
    apiFetch('/api/settings/dump-sql')
      .then(async res => {
        if (!res.ok) {
          let msg = 'Gagal membuat dump database dari server';
          try {
            const json = await res.json();
            if (json.message) msg = json.message;
          } catch { /* ignore non-JSON error body */ }
          throw new Error(msg);
        }
        const disposition = res.headers.get('Content-Disposition') || '';
        const match = disposition.match(/filename="?([^";]+)"?/i);
        const fallback = `radius_${new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19)}.sql.gz`;
        const filename = match ? match[1] : fallback;
        const blob = await res.blob();
        return { blob, filename };
      })
      .then(({ blob, filename }) => {
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.URL.revokeObjectURL(url);
        addNotification(`Dump database berhasil diunduh (${filename}).`, 'success');
      })
      .catch(err => {
        addNotification('Gagal mengunduh dump SQL: ' + err.message, 'error');
      })
      .finally(() => {
        setIsDumping(false);
      });
  };

  const handleFileChange = (e) => {
    if (e.target.files && e.target.files[0]) {
      setRestoreFile(e.target.files[0]);
    } else {
      setRestoreFile(null);
    }
  };

  const handleRestore = () => {
    if (!restoreFile || isRestoring) return;

    const lowerName = restoreFile.name.toLowerCase();
    const isGzip = lowerName.endsWith('.gz');
    const isJson = lowerName.endsWith('.json');

    if (!isGzip && !isJson) {
      addNotification('Format file tidak didukung. Pilih file .json, .sql.gz, atau .gz.', 'error');
      return;
    }

    const maxBytes = 100 * 1024 * 1024;
    if (restoreFile.size > maxBytes) {
      addNotification('Ukuran file backup melebihi batas maksimal 100 MB.', 'error');
      return;
    }

    const confirmRestore = window.confirm(
      'APAKAH ANDA YAKIN? Proses restore akan MENGHAPUS SEMUA DATA saat ini di database billing dan RADIUS Anda dan menggantinya dengan data dari file backup!'
    );
    if (!confirmRestore) return;

    if (isGzip) {
      setIsRestoring(true);
      setRestoreProgress(0);
      setRestoreError('');
      setRestoreStatusText('Mengunggah file backup ke server...');
      addNotification('Sedang mengunggah & memulihkan file .sql.gz ke server...', 'info');

      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/settings/restore-sql', true);
      const token = localStorage.getItem('rtrwnet_token');
      if (token) {
        xhr.setRequestHeader('Authorization', `Bearer ${token}`);
      }
      xhr.setRequestHeader('Content-Type', 'application/gzip');
      xhr.timeout = 5 * 60 * 1000;

      xhr.upload.onprogress = (evt) => {
        if (evt.lengthComputable && evt.total > 0) {
          const pct = Math.min(99, Math.round((evt.loaded / evt.total) * 100));
          setRestoreProgress(pct);
          setRestoreStatusText(`Mengunggah file... (${pct}%)`);
        }
      };

      xhr.upload.onload = () => {
        setRestoreProgress(100);
        setRestoreStatusText('Upload selesai. Mengekstrak & memulihkan database di PostgreSQL...');
      };

      xhr.onload = () => {
        if (xhr.status === 401) {
          localStorage.removeItem('rtrwnet_token');
          window.location.reload();
          return;
        }
        try {
          const json = JSON.parse(xhr.responseText || '{}');
          if (xhr.status >= 200 && xhr.status < 300 && json.success) {
            setRestoreProgress(100);
            setRestoreStatusText('Restore database berhasil! Memuat ulang halaman...');
            addNotification('Restore database (.sql.gz) berhasil! Mengatur ulang halaman...', 'success');
            setTimeout(() => {
              window.location.reload();
            }, 2000);
          } else {
            const msg = json.message || `Server error (${xhr.status})`;
            setRestoreError(msg);
            setRestoreStatusText('');
            addNotification('Restore gagal: ' + msg, 'error');
            setIsRestoring(false);
          }
        } catch (parseErr) {
          const msg = `Respons server tidak valid (${xhr.status})`;
          setRestoreError(msg);
          setRestoreStatusText('');
          addNotification('Restore gagal: ' + msg, 'error');
          setIsRestoring(false);
        }
      };

      xhr.onerror = () => {
        const msg = 'Koneksi ke server terputus saat proses restore.';
        setRestoreError(msg);
        setRestoreStatusText('');
        addNotification('Restore gagal: ' + msg, 'error');
        setIsRestoring(false);
      };

      xhr.ontimeout = () => {
        const msg = 'Proses restore melebihi batas waktu 5 menit.';
        setRestoreError(msg);
        setRestoreStatusText('');
        addNotification('Restore gagal: ' + msg, 'error');
        setIsRestoring(false);
      };

      xhr.send(restoreFile);
      return;
    }

    setIsRestoring(true);
    addNotification('Sedang membaca file backup...', 'info');
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const backupData = JSON.parse(e.target.result);
        if (!backupData.tables || backupData.app !== 'RadiusBill') {
          throw new Error('Format file backup tidak valid untuk RadiusBill.');
        }

        addNotification('Sedang mengirim data restore ke server...', 'info');
        apiFetch('/api/settings/restore', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ tables: backupData.tables })
        })
        .then(res => res.json())
        .then(json => {
          if (json.success) {
            addNotification('Restore database berhasil! Mengatur ulang halaman...', 'success');
            setTimeout(() => {
              window.location.reload();
            }, 2000);
          } else {
            addNotification('Restore gagal: ' + json.message, 'error');
            setIsRestoring(false);
          }
        })
        .catch(err => {
          addNotification('Restore gagal: ' + err.message, 'error');
          setIsRestoring(false);
        });

      } catch (err) {
        addNotification('Gagal memproses file backup: ' + err.message, 'error');
        setIsRestoring(false);
      }
    };
    reader.readAsText(restoreFile);
  };

  const handlePrune = () => {
    const confirmPrune = window.confirm(
      'Apakah Anda yakin ingin membersihkan log dan sesi lama? Tindakan ini akan menghapus log sistem > 14 hari, log voucher kedaluwarsa > 90 hari, log autentikasi > 7 hari, dan riwayat sesi selesai > 30 hari secara permanen.'
    );
    if (!confirmPrune) return;
    
    addNotification('Sedang membersihkan database...', 'info');
    apiFetch('/api/settings/prune', {
      method: 'POST'
    })
    .then(res => res.json())
    .then(json => {
      if (json.success) {
        addNotification(json.message, 'success');
      } else {
        addNotification('Pembersihan gagal: ' + json.message, 'error');
      }
    })
    .catch(err => {
      addNotification('Pembersihan gagal: ' + err.message, 'error');
    });
  };

  return (
    <div className="w-full space-y-6 animate-fadeIn">
      {/* Title */}
      <div>
        <h2 className="font-headline-sm text-headline-sm text-on-surface">Pengaturan Sistem</h2>
        <p className="font-body-md text-body-md text-on-surface-variant mt-1">Konfigurasi server FreeRADIUS, integrasi Mikrotik API, dan preferensi aplikasi.</p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
        
        {/* Settings Navigation */}
        <div className="lg:col-span-1 space-y-2">
          <button 
            onClick={() => setActiveTab('freeradius')}
            className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl transition-colors font-label-md text-left ${activeTab === 'freeradius' ? 'bg-primary text-on-primary shadow-sm' : 'hover:bg-surface-container text-on-surface-variant'}`}
          >
            <span className="material-symbols-outlined text-[20px]">dns</span>
            Server FreeRADIUS
          </button>
          <button 
            onClick={() => setActiveTab('mikrotik')}
            className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl transition-colors font-label-md text-left ${activeTab === 'mikrotik' ? 'bg-primary text-on-primary shadow-sm' : 'hover:bg-surface-container text-on-surface-variant'}`}
          >
            <span className="material-symbols-outlined text-[20px]">router</span>
            Mikrotik API
          </button>
          <button 
            onClick={() => setActiveTab('preferences')}
            className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl transition-colors font-label-md text-left ${activeTab === 'preferences' ? 'bg-primary text-on-primary shadow-sm' : 'hover:bg-surface-container text-on-surface-variant'}`}
          >
            <span className="material-symbols-outlined text-[20px]">tune</span>
            Preferensi Aplikasi
          </button>
          <button 
            onClick={() => setActiveTab('messages')}
            className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl transition-colors font-label-md text-left ${activeTab === 'messages' ? 'bg-primary text-on-primary shadow-sm' : 'hover:bg-surface-container text-on-surface-variant'}`}
          >
            <span className="material-symbols-outlined text-[20px]">chat</span>
            Pesan Kustom
          </button>
          <button 
            onClick={() => setActiveTab('backup')}
            className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl transition-colors font-label-md text-left ${activeTab === 'backup' ? 'bg-primary text-on-primary shadow-sm' : 'hover:bg-surface-container text-on-surface-variant'}`}
          >
            <span className="material-symbols-outlined text-[20px]">backup</span>
            Backup & Restore
          </button>
        </div>

        {/* Settings Form Content */}
        <div className="lg:col-span-3">
          <div className="bg-surface-container-lowest border border-surface-variant/70 rounded-xl shadow-sm p-6">
            
            {/* FreeRADIUS Settings */}
            {activeTab === 'freeradius' && (
              <div className="space-y-6 animate-fadeIn">
                <div className="border-b border-surface-variant pb-4 mb-4">
                  <h3 className="font-title-md text-title-md text-on-surface">Koneksi Database FreeRADIUS</h3>
                  <p className="text-[13px] text-on-surface-variant mt-1">Kredensial database MySQL/MariaDB yang digunakan oleh FreeRADIUS.</p>
                </div>
                
                <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                  <div className="space-y-1.5">
                    <label className="text-[13px] font-semibold text-on-surface">Database Host</label>
                    <input 
                      type="text" 
                      value={radiusConfig.host}
                      onChange={(e) => setRadiusConfig({...radiusConfig, host: e.target.value})}
                      className="w-full px-4 py-2 bg-surface-container-low border border-surface-variant rounded-lg font-mono text-[14px] text-on-surface focus:outline-none focus:border-primary transition-colors"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-[13px] font-semibold text-on-surface">Database Port</label>
                    <input 
                      type="text" 
                      value={radiusConfig.port}
                      onChange={(e) => setRadiusConfig({...radiusConfig, port: e.target.value})}
                      className="w-full px-4 py-2 bg-surface-container-low border border-surface-variant rounded-lg font-mono text-[14px] text-on-surface focus:outline-none focus:border-primary transition-colors"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-[13px] font-semibold text-on-surface">Database User</label>
                    <input 
                      type="text" 
                      value={radiusConfig.dbUser}
                      onChange={(e) => setRadiusConfig({...radiusConfig, dbUser: e.target.value})}
                      className="w-full px-4 py-2 bg-surface-container-low border border-surface-variant rounded-lg font-mono text-[14px] text-on-surface focus:outline-none focus:border-primary transition-colors"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-[13px] font-semibold text-on-surface">Database Password</label>
                    <input 
                      type="password" 
                      value={radiusConfig.dbPass}
                      onChange={(e) => setRadiusConfig({...radiusConfig, dbPass: e.target.value})}
                      className="w-full px-4 py-2 bg-surface-container-low border border-surface-variant rounded-lg font-mono text-[14px] text-on-surface focus:outline-none focus:border-primary transition-colors"
                    />
                  </div>
                  <div className="space-y-1.5 md:col-span-2">
                    <label className="text-[13px] font-semibold text-on-surface">RADIUS Secret Key</label>
                    <input 
                      type="password" 
                      value={radiusConfig.secret}
                      onChange={(e) => setRadiusConfig({...radiusConfig, secret: e.target.value})}
                      className="w-full px-4 py-2 bg-surface-container-low border border-surface-variant rounded-lg font-mono text-[14px] text-on-surface focus:outline-none focus:border-primary transition-colors"
                    />
                    <p className="text-[11px] text-on-surface-variant">Shared secret yang dikonfigurasi di clients.conf</p>
                  </div>
                  
                  <div className="space-y-1.5 md:col-span-2 border-t border-surface-variant pt-4 mt-2">
                    <label className="text-[13px] font-semibold text-on-surface">Pembersihan Sesi Otomatis (Stale Session Timeout)</label>
                    <div className="flex items-center gap-3">
                      <input 
                        type="number" 
                        value={radiusConfig.staleTimeout}
                        onChange={(e) => setRadiusConfig({...radiusConfig, staleTimeout: e.target.value})}
                        className="w-24 px-4 py-2 bg-surface-container-low border border-surface-variant rounded-lg font-mono text-[14px] text-on-surface focus:outline-none focus:border-primary transition-colors"
                      />
                      <span className="text-[13px] text-on-surface-variant">Menit</span>
                    </div>
                    <p className="text-[11px] text-on-surface-variant">Durasi tunggu sebelum sistem memutus otomatis sesi yang menggantung tanpa adanya laporan (Interim-Update) dari Mikrotik. Set 0 untuk menonaktifkan.</p>
                  </div>

                  <div className="space-y-1.5 md:col-span-2 border-t border-surface-variant pt-4 mt-2">
                    <label className="text-[13px] font-semibold text-on-surface">Interval Pengecekan Cron Job (Kedaluwarsa)</label>
                    <div className="flex items-center space-x-2">
                      <select 
                        value={radiusConfig.cronInterval}
                        onChange={(e) => setRadiusConfig({...radiusConfig, cronInterval: e.target.value})}
                        className="w-full px-4 py-2.5 bg-surface-container-low border border-surface-variant rounded-lg font-body-md text-[14px] text-on-surface focus:outline-none focus:border-primary transition-colors cursor-pointer"
                      >
                        <option value="* * * * *">Setiap 1 Menit (Paling Cepat)</option>
                        <option value="*/2 * * * *">Setiap 2 Menit</option>
                        <option value="*/5 * * * *">Setiap 5 Menit (Standar)</option>
                        <option value="*/10 * * * *">Setiap 10 Menit</option>
                        <option value="*/15 * * * *">Setiap 15 Menit</option>
                        <option value="*/30 * * * *">Setiap 30 Menit</option>
                        <option value="0 * * * *">Setiap 60 Menit (1 Jam)</option>
                      </select>
                    </div>
                    <p className="text-[11px] text-on-surface-variant">Seberapa sering sistem di latar belakang mengecek dan menendang (kick) pengguna yang kedaluwarsa.</p>
                  </div>

                  <div className="space-y-1.5 md:col-span-2 border-t border-surface-variant pt-4 mt-2">
                    <label className="text-[13px] font-semibold text-on-surface">Mode Kedaluwarsa Voucher (Voucher Expiry Mode)</label>
                    <select 
                      value={radiusConfig.voucherExpireMode}
                      onChange={(e) => setRadiusConfig({...radiusConfig, voucherExpireMode: e.target.value})}
                      className="w-full px-4 py-2.5 bg-surface-container-low border border-surface-variant rounded-lg font-body-md text-[14px] text-on-surface focus:outline-none focus:border-primary transition-colors cursor-pointer"
                    >
                      <option value="sqlcounter">Mode Standar (SQL Counter untuk Kuota Uptime, Cron untuk Masa Aktif)</option>
                      <option value="cronjob">Mode Berlapis / Dual Mode (Cron Job juga ikut memaksa putus Kuota Uptime)</option>
                    </select>
                    <p className="text-[11px] text-on-surface-variant">
                      Pilih bagaimana sistem memproses voucher yang kehabisan kuota. Pemutusan karena masa aktif (kadaluarsa kalender) akan selalu berjalan otomatis di kedua mode.
                    </p>
                  </div>

                  <div className="space-y-1.5 md:col-span-2 border-t border-surface-variant pt-4 mt-2">
                    <label className="text-[13px] font-semibold text-on-surface">Mode Kedaluwarsa Member (Member Expiry Mode)</label>
                    <select 
                      value={radiusConfig.memberExpireMode}
                      onChange={(e) => setRadiusConfig({...radiusConfig, memberExpireMode: e.target.value})}
                      className="w-full px-4 py-2.5 bg-surface-container-low border border-surface-variant rounded-lg font-body-md text-[14px] text-on-surface focus:outline-none focus:border-primary transition-colors cursor-pointer"
                    >
                      <option value="sqlcounter">Mode Standar (SQL Counter untuk Kuota Uptime, Cron untuk Masa Aktif)</option>
                      <option value="cronjob">Mode Berlapis / Dual Mode (Cron Job juga ikut memaksa putus Kuota Uptime)</option>
                    </select>
                    <p className="text-[11px] text-on-surface-variant">
                      Pilih bagaimana sistem memproses member yang kehabisan kuota. Pemutusan karena masa aktif kalender akan selalu berjalan otomatis.
                    </p>
                  </div>
                </div>

                <div className="pt-4 flex items-center justify-between">
                  <button onClick={() => handleTestConnection('Database FreeRADIUS')} className="px-4 py-2 text-primary hover:bg-primary/10 rounded-lg transition-colors font-label-md flex items-center gap-2">
                    <span className="material-symbols-outlined text-[18px]">cell_tower</span>
                    Test Koneksi
                  </button>
                  <button onClick={handleSave} className="px-6 py-2 bg-primary hover:bg-primary-container text-on-primary rounded-lg transition-colors font-label-md shadow-sm">
                    Simpan Pengaturan
                  </button>
                </div>
              </div>
            )}

            {/* Mikrotik Settings */}
            {activeTab === 'mikrotik' && (
              <div className="space-y-6 animate-fadeIn">
                <div className="border-b border-surface-variant pb-4 mb-4">
                  <h3 className="font-title-md text-title-md text-on-surface">Integrasi Mikrotik API</h3>
                  <p className="text-[13px] text-on-surface-variant mt-1">Konfigurasi untuk komunikasi langsung dengan RouterBoard via API (untuk Kick User, Cek Interfaces).</p>
                </div>
                
                <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                  <div className="space-y-1.5">
                    <label className="text-[13px] font-semibold text-on-surface">Router IP / Host</label>
                    <input 
                      type="text" 
                      value={mikrotikConfig.host}
                      onChange={(e) => setMikrotikConfig({...mikrotikConfig, host: e.target.value})}
                      className="w-full px-4 py-2 bg-surface-container-low border border-surface-variant rounded-lg font-mono text-[14px] text-on-surface focus:outline-none focus:border-primary transition-colors"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-[13px] font-semibold text-on-surface">API Port</label>
                    <input 
                      type="text" 
                      value={mikrotikConfig.port}
                      onChange={(e) => setMikrotikConfig({...mikrotikConfig, port: e.target.value})}
                      placeholder="8728 (atau 8729 untuk SSL)"
                      className="w-full px-4 py-2 bg-surface-container-low border border-surface-variant rounded-lg font-mono text-[14px] text-on-surface focus:outline-none focus:border-primary transition-colors"
                    />
                  </div>
                  <div className="space-y-1.5 md:col-span-2">
                    <label className="text-[13px] font-semibold text-on-surface">API Username</label>
                    <input 
                      type="text" 
                      value={mikrotikConfig.apiUser}
                      onChange={(e) => setMikrotikConfig({...mikrotikConfig, apiUser: e.target.value})}
                      className="w-full px-4 py-2 bg-surface-container-low border border-surface-variant rounded-lg font-mono text-[14px] text-on-surface focus:outline-none focus:border-primary transition-colors"
                    />
                  </div>
                  <div className="space-y-1.5 md:col-span-2">
                    <label className="text-[13px] font-semibold text-on-surface">API Password</label>
                    <input 
                      type="password" 
                      value={mikrotikConfig.apiPass}
                      onChange={(e) => setMikrotikConfig({...mikrotikConfig, apiPass: e.target.value})}
                      className="w-full px-4 py-2 bg-surface-container-low border border-surface-variant rounded-lg font-mono text-[14px] text-on-surface focus:outline-none focus:border-primary transition-colors"
                    />
                  </div>
                </div>

                <div className="mt-4 p-4 bg-tertiary-container/30 border border-tertiary/20 rounded-xl">
                  <div className="flex items-start gap-3">
                    <span className="material-symbols-outlined text-tertiary mt-0.5 text-[20px]">info</span>
                    <div>
                      <h4 className="font-semibold text-[14px] text-on-surface">Panduan Isolir Captive Portal</h4>
                      <p className="text-[13px] text-on-surface-variant mt-1 leading-relaxed">
                        Tombol <strong>Setup Isolir Hotspot</strong> akan membuat IP Pool, Bridge, Hotspot Server, dan Profile PPPoE Isolir secara otomatis di MikroTik. <br/>
                        <strong>PENTING:</strong> Setelah ditekan, Anda wajib mengedit file <code className="bg-surface-variant px-1.5 py-0.5 rounded text-[12px]">hotspot/login.html</code> di menu <em>Files</em> MikroTik untuk membuat halaman pemberitahuan tunggakan.
                      </p>
                    </div>
                  </div>
                </div>

                <div className="pt-4 flex items-center justify-between border-t border-surface-variant mt-2">
                  <div className="flex gap-3">
                    <button onClick={() => handleTestConnection('Mikrotik API')} className="px-4 py-2 text-primary hover:bg-primary/10 rounded-lg transition-colors font-label-md flex items-center gap-2">
                      <span className="material-symbols-outlined text-[18px]">wifi_tethering</span>
                      Test Koneksi
                    </button>
                    <button onClick={handleSetupIsolir} className="px-4 py-2 text-error hover:bg-error/10 rounded-lg transition-colors font-label-md flex items-center gap-2" title="Setup Hotspot Captive Portal & Profile PPPoE Isolir otomatis">
                      <span className="material-symbols-outlined text-[18px]">security</span>
                      Setup Isolir Hotspot (Captive Portal)
                    </button>
                  </div>
                  <button onClick={handleSave} className="px-6 py-2 bg-primary hover:bg-primary-container text-on-primary rounded-lg transition-colors font-label-md shadow-sm">
                    Simpan Pengaturan
                  </button>
                </div>
              </div>
            )}

            {/* Application Preferences */}
            {activeTab === 'preferences' && (
              <div className="space-y-6 animate-fadeIn">
                <div className="border-b border-surface-variant pb-4 mb-4">
                  <h3 className="font-title-md text-title-md text-on-surface">Preferensi Dashboard</h3>
                  <p className="text-[13px] text-on-surface-variant mt-1">Pengaturan antarmuka dan perilaku aplikasi Billing.</p>
                </div>
                
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div className="space-y-1.5">
                    <label className="text-[13px] font-semibold text-on-surface">Tema Tampilan</label>
                    <select 
                      value={appPreferences.theme}
                      onChange={(e) => setAppPreferences({...appPreferences, theme: e.target.value})}
                      className="w-full px-4 py-2.5 bg-surface-container-low border border-surface-variant rounded-lg font-body-md text-[14px] text-on-surface focus:outline-none focus:border-primary transition-colors appearance-none"
                    >
                      <option value="system">Mengikuti Sistem (Auto)</option>
                      <option value="light">Mode Terang (Light)</option>
                      <option value="dark">Mode Gelap (Dark)</option>
                    </select>
                  </div>
                  
                  <div className="space-y-1.5">
                    <label className="text-[13px] font-semibold text-on-surface">Bahasa Dashboard</label>
                    <select 
                      value={appPreferences.language}
                      onChange={(e) => setAppPreferences({...appPreferences, language: e.target.value})}
                      className="w-full px-4 py-2.5 bg-surface-container-low border border-surface-variant rounded-lg font-body-md text-[14px] text-on-surface focus:outline-none focus:border-primary transition-colors appearance-none"
                    >
                      <option value="id">Bahasa Indonesia</option>
                      <option value="en">English</option>
                    </select>
                  </div>

                  <div className="space-y-1.5 md:col-span-2">
                    <label className="text-[13px] font-semibold text-on-surface">Interval Auto-Sync Background (Detik)</label>
                    <div className="flex gap-4">
                      {['10', '30', '60', '300'].map(val => (
                        <label key={val} className="flex items-center gap-2 cursor-pointer">
                          <input 
                            type="radio" 
                            name="autosync" 
                            value={val}
                            checked={appPreferences.autoSync === val}
                            onChange={(e) => setAppPreferences({...appPreferences, autoSync: e.target.value})}
                            className="w-4 h-4 text-primary bg-surface-container border-surface-variant focus:ring-primary"
                          />
                          <span className="text-[14px] text-on-surface">{val}s</span>
                        </label>
                      ))}
                    </div>
                    <p className="text-[11px] text-on-surface-variant mt-2">Seberapa sering dashboard menarik data terbaru dari server di latar belakang.</p>
                  </div>
                </div>

                <div className="pt-4 flex items-center justify-between border-t border-surface-variant mt-2">
                  <button 
                    onClick={() => setEditorOpen(true)}
                    className="bg-surface-container-high border border-surface-variant text-slate-700 hover:bg-surface-container-highest px-4 py-2 rounded-lg font-label-md flex items-center gap-2 transition-colors"
                  >
                    <span className="material-symbols-outlined text-[18px]">brush</span>
                    Edit Template Cetak Voucher
                  </button>
                  <button onClick={handleSave} className="px-6 py-2 bg-primary hover:bg-primary-container text-on-primary rounded-lg transition-colors font-label-md shadow-sm">
                    Simpan Preferensi
                  </button>
                </div>
              </div>
            )}

            {/* Custom Messages Settings */}
            {activeTab === 'messages' && (
              <div className="space-y-6 animate-fadeIn">
                <div className="border-b border-surface-variant pb-4 mb-4">
                  <h3 className="font-title-md text-title-md text-on-surface">Pesan Penolakan (Custom Reject Messages)</h3>
                  <p className="text-[13px] text-on-surface-variant mt-1">Pesan yang ditampilkan di halaman login Mikrotik ketika akses voucher ditolak.</p>
                </div>
                
                <div className="grid grid-cols-1 gap-6">
                  <div className="space-y-1.5">
                    <label className="text-[13px] font-semibold text-on-surface">Pesan: Voucher Kedaluwarsa / Kuota Habis</label>
                    <input 
                      type="text" 
                      value={customMessages.voucherExpired}
                      onChange={(e) => setCustomMessages({...customMessages, voucherExpired: e.target.value})}
                      className="w-full px-4 py-2 bg-surface-container-low border border-surface-variant rounded-lg font-body-md text-[14px] text-on-surface focus:outline-none focus:border-primary transition-colors"
                    />
                    <p className="text-[11px] text-on-surface-variant">Ditampilkan ketika masa aktif atau batas kuota voucher telah tercapai.</p>
                  </div>
                  
                  <div className="space-y-1.5">
                    <label className="text-[13px] font-semibold text-on-surface">Pesan: MAC Address Terkunci (Device Beda)</label>
                    <input 
                      type="text" 
                      value={customMessages.macLocked}
                      onChange={(e) => setCustomMessages({...customMessages, macLocked: e.target.value})}
                      className="w-full px-4 py-2 bg-surface-container-low border border-surface-variant rounded-lg font-body-md text-[14px] text-on-surface focus:outline-none focus:border-primary transition-colors"
                    />
                    <p className="text-[11px] text-on-surface-variant">Ditampilkan ketika seseorang mencoba menggunakan voucher yang sudah terikat dengan perangkat lain (jika MAC Binding aktif).</p>
                  </div>
                  
                  <div className="space-y-1.5">
                    <label className="text-[13px] font-semibold text-on-surface">Pesan: Voucher Tidak Ditemukan / Salah</label>
                    <input 
                      type="text" 
                      value={customMessages.invalidVoucher}
                      onChange={(e) => setCustomMessages({...customMessages, invalidVoucher: e.target.value})}
                      className="w-full px-4 py-2 bg-surface-container-low border border-surface-variant rounded-lg font-body-md text-[14px] text-on-surface focus:outline-none focus:border-primary transition-colors"
                    />
                    <p className="text-[11px] text-on-surface-variant">Ditampilkan ketika pengguna salah mengetik kode voucher atau voucher memang tidak ada di database.</p>
                  </div>
                </div>

                <div className="pt-4 flex items-center justify-end">
                  <button onClick={handleSave} className="px-6 py-2 bg-primary hover:bg-primary-container text-on-primary rounded-lg transition-colors font-label-md shadow-sm">
                    Simpan Pesan
                  </button>
                </div>
              </div>
            )}

            {/* Backup & Restore Settings */}
            {activeTab === 'backup' && (
              <div className="space-y-6 animate-fadeIn">
                <div className="border-b border-surface-variant pb-4 mb-4">
                  <h3 className="font-title-md text-title-md text-on-surface">Backup & Restore Database</h3>
                  <p className="text-[13px] text-on-surface-variant mt-1">Ekspor seluruh data billing dan konfigurasi RADIUS ke file eksternal, atau pulihkan dari file cadangan sebelumnya.</p>
                </div>
                
                <div className="space-y-6">
                  {/* Backup Section */}
                  <div className="p-4 bg-surface-container-low border border-surface-variant rounded-xl flex flex-col md:flex-row md:items-center justify-between gap-4">
                    <div className="space-y-1">
                      <h4 className="font-semibold text-[14px] text-on-surface">Backup Database (Ekspor)</h4>
                      <p className="text-[12px] text-on-surface-variant leading-relaxed">
                        Unduh full dump PostgreSQL <strong>.sql.gz</strong> (skema, data, sequence, &amp; trigger — direkomendasikan) atau salinan data tabel dalam format <strong>.json</strong>.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 self-start md:self-auto shrink-0">
                      <button 
                        onClick={handleDownloadDumpSql}
                        disabled={isDumping}
                        className={`px-4 py-2.5 rounded-lg transition-colors font-label-md shadow-sm flex items-center gap-2 ${isDumping ? 'bg-surface-variant text-on-surface-variant/60 cursor-not-allowed' : 'bg-primary hover:bg-primary-container text-on-primary'}`}
                      >
                        <span className="material-symbols-outlined text-[18px]">database</span>
                        {isDumping ? 'Membuat Dump...' : 'Unduh Dump (.sql.gz)'}
                      </button>
                      <button 
                        onClick={handleDownloadBackup}
                        className="px-4 py-2.5 bg-surface-container hover:bg-surface-variant text-on-surface border border-surface-variant rounded-lg transition-colors font-label-md flex items-center gap-2"
                      >
                        <span className="material-symbols-outlined text-[18px]">download</span>
                        Backup (.json)
                      </button>
                    </div>
                  </div>
                  
                  {/* Restore Section */}
                  <div className="p-4 bg-surface-container-low border border-surface-variant rounded-xl space-y-4">
                    <div className="space-y-1">
                      <h4 className="font-semibold text-[14px] text-on-surface">Restore Database (Impor)</h4>
                      <p className="text-[12px] text-on-surface-variant leading-relaxed">
                        Pilih file cadangan <strong>.json</strong> hasil Unduh Backup atau dump PostgreSQL <strong>.sql.gz / .gz</strong> hasil auto backup untuk memulihkan seluruh data database. <br/>
                        <span className="text-error font-medium">PERINGATAN: Tindakan ini akan menghapus seluruh data yang ada saat ini dan menggantinya dengan data dari file backup!</span>
                      </p>
                    </div>
                    
                    <div className="flex flex-col md:flex-row md:items-center gap-3 pt-2">
                      <input 
                        type="file" 
                        accept=".json,.gz"
                        onChange={handleFileChange}
                        disabled={isRestoring}
                        className="text-[13px] text-on-surface-variant file:mr-4 file:py-2 file:px-4 file:rounded-lg file:border-0 file:text-[13px] file:font-semibold file:bg-primary/10 file:text-primary hover:file:bg-primary/20 cursor-pointer disabled:opacity-50"
                      />
                      <button 
                        onClick={handleRestore}
                        disabled={!restoreFile || isRestoring}
                        className={`px-5 py-2 rounded-lg transition-colors font-label-md flex items-center gap-2 self-start md:self-auto ${restoreFile && !isRestoring ? 'bg-error hover:bg-error/10 text-on-error border border-error/20' : 'bg-surface-variant text-on-surface-variant/40 cursor-not-allowed'}`}
                      >
                        <span className="material-symbols-outlined text-[18px]">upload</span>
                        {isRestoring ? 'Memulihkan...' : 'Mulai Restore'}
                      </button>
                    </div>

                    {(isRestoring || restoreStatusText || restoreError) && (
                      <div className="pt-2 space-y-2">
                        {restoreStatusText && (
                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between text-[12px]">
                              <span className="text-on-surface font-medium flex items-center gap-2">
                                {isRestoring && (
                                  <span className="inline-block w-3.5 h-3.5 border-2 border-primary border-t-transparent rounded-full animate-spin" />
                                )}
                                {restoreStatusText}
                              </span>
                              <span className="font-mono font-semibold text-primary">{restoreProgress}%</span>
                            </div>
                            <div className="w-full h-2 bg-surface-variant rounded-full overflow-hidden">
                              <div
                                className="h-full bg-primary transition-all duration-300 rounded-full"
                                style={{ width: `${restoreProgress}%` }}
                              />
                            </div>
                          </div>
                        )}
                        {restoreError && (
                          <div className="p-3 rounded-lg bg-error-container text-on-error-container text-[12px] font-medium">
                            {restoreError}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Prune Section */}
                  <div className="p-4 bg-surface-container-low border border-surface-variant rounded-xl flex flex-col md:flex-row md:items-center justify-between gap-4">
                    <div className="space-y-1">
                      <h4 className="font-semibold text-[14px] text-on-surface">Pembersihan Database (Optimasi)</h4>
                      <p className="text-[12px] text-on-surface-variant leading-relaxed">Hapus log sistem (&gt;14 hari), log auth (&gt;7 hari), log voucher lama (&gt;90 hari), dan riwayat sesi selesai (&gt;30 hari) secara permanen untuk memperkecil ukuran backup dan mempercepat server.</p>
                    </div>
                    <button 
                      onClick={handlePrune}
                      className="px-5 py-2.5 bg-error/10 hover:bg-error/20 text-error rounded-lg transition-colors font-label-md flex items-center gap-2 self-start md:self-auto"
                    >
                      <span className="material-symbols-outlined text-[18px]">delete_sweep</span>
                      Bersihkan Log Lama
                    </button>
                  </div>
                </div>
              </div>
            )}
            
          </div>
        </div>
      </div>

      <VoucherTemplateEditor 
        isOpen={editorOpen} 
        onClose={() => setEditorOpen(false)} 
        initialTemplate={voucherTemplate} 
        defaultTemplate={defaultTemplate}
        onSave={(newTemplate) => {
          setVoucherTemplate(newTemplate);
          addNotification('Template cetak voucher berhasil diperbarui.', 'success');
        }} 
      />
    </div>
  );
}
