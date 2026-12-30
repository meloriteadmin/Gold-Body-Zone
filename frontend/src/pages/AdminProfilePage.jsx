import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  KeyRound,
  Loader2,
  Mail,
  Pencil,
  ShieldCheck,
  Upload,
  User,
  X,
} from 'lucide-react';
import { AdminButton, AdminToast, humanizeError } from '../components/admin/AdminUi.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { apiClient } from '../lib/apiClient.js';
import { formatDateTime } from '../utils/formatters.js';

export function AdminProfilePage() {
  const navigate = useNavigate();
  const {
    accessToken,
    adminProfile,
    setAdminProfile,
    refreshAdminProfile,
    changePassword,
  } = useAuth();

  const [isEditingProfile, setIsEditingProfile] = useState(false);
  const [fullNameDraft, setFullNameDraft] = useState(adminProfile?.fullName || '');
  const [saving, setSaving] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [error, setError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');

  const [changingPassword, setChangingPassword] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordError, setPasswordError] = useState('');

  useEffect(() => {
    refreshAdminProfile().catch(() => {});
  }, [refreshAdminProfile]);

  useEffect(() => {
    setFullNameDraft(adminProfile?.fullName || '');
  }, [adminProfile?.fullName]);

  const handleStartEditing = () => {
    setFullNameDraft(adminProfile?.fullName || '');
    setError('');
    setSuccessMessage('');
    setIsEditingProfile(true);
  };

  const handleCancelEditing = () => {
    setFullNameDraft(adminProfile?.fullName || '');
    setError('');
    setIsEditingProfile(false);
  };

  const handleSaveProfile = async (e) => {
    e.preventDefault();
    setError('');
    setSuccessMessage('');
    setSaving(true);
    try {
      const res = await apiClient.updateAdminProfile(accessToken, {
        fullName: fullNameDraft.trim() || null,
      });
      setAdminProfile(res.profile);
      setSuccessMessage('Profile updated successfully.');
      setIsEditingProfile(false);
    } catch (err) {
      setError(humanizeError(err.message, 'Failed to update admin profile.'));
    } finally {
      setSaving(false);
    }
  };

  const handleAvatarUpload = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setError('Profile image must be JPEG, PNG, or WebP.');
      return;
    }

    setError('');
    setSuccessMessage('');
    setUploadingAvatar(true);
    try {
      const res = await apiClient.uploadAdminAvatar(accessToken, file);
      setAdminProfile(res.profile);
      setSuccessMessage('Profile image updated.');
    } catch (err) {
      setError(humanizeError(err.message, 'Failed to upload profile image.'));
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handleChangePassword = async (event) => {
    event.preventDefault();
    setPasswordError('');
    if (newPassword.length < 12 || newPassword !== confirmPassword) {
      setPasswordError('New password must have at least 12 characters and match the confirmation.');
      return;
    }
    setChangingPassword(true);
    try {
      await changePassword(currentPassword, newPassword);
      navigate('/admin/login', { replace: true });
    } catch (err) {
      setPasswordError(humanizeError(err.message, 'Could not change password.'));
    } finally {
      setChangingPassword(false);
    }
  };

  const displayName = adminProfile?.fullName?.trim() || '';
  const displayEmail = adminProfile?.email || '';
  const formattedRole = adminProfile?.role
    ? adminProfile.role
        .toLowerCase()
        .split('_')
        .map((part, i) => (i === 0 ? part.charAt(0).toUpperCase() + part.slice(1) : part))
        .join(' ')
    : '—';

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <section className="rounded-2xl border border-white/10 bg-[#1a1a1a] p-6">
        <div className="flex flex-col gap-5 border-b border-white/[0.08] pb-6 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
            <div className="relative shrink-0">
              {adminProfile?.avatarUrl ? (
                <img
                  src={adminProfile.avatarUrl}
                  alt={displayName || displayEmail || 'Admin profile'}
                  className="h-20 w-20 rounded-2xl border border-white/15 object-cover"
                />
              ) : (
                <div className="flex h-20 w-20 items-center justify-center rounded-2xl bg-gradient-to-br from-[#F15A24] to-[#E94B16]">
                  <User className="h-9 w-9 text-white" />
                </div>
              )}
            </div>

            <div>
              {displayName ? (
                <h2 className="font-display text-3xl font-extrabold tracking-wide text-white uppercase">
                  {displayName}
                </h2>
              ) : (
                <div className="flex flex-wrap items-baseline gap-3">
                  <h2 className="text-xl font-bold text-white">{displayEmail || 'Admin'}</h2>
                  {!isEditingProfile && (
                    <button
                      type="button"
                      onClick={handleStartEditing}
                      className="text-xs font-semibold text-[#fb784b] hover:underline"
                    >
                      Add your name
                    </button>
                  )}
                </div>
              )}
              {displayName && displayEmail && (
                <p className="mt-1 flex items-center gap-2 text-xs text-zinc-400">
                  <Mail className="h-3.5 w-3.5 text-[#F15A24]" />
                  {displayEmail}
                </p>
              )}

              <label className="mt-3 inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl border border-white/10 bg-[#171717] px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:border-[#F15A24]/50">
                {uploadingAvatar ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#F15A24]" aria-hidden="true" />
                ) : (
                  <Upload className="h-3.5 w-3.5 text-[#F15A24]" aria-hidden="true" />
                )}
                {uploadingAvatar ? 'Uploading…' : 'Update profile image'}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  disabled={uploadingAvatar}
                  onChange={handleAvatarUpload}
                  className="hidden"
                />
              </label>
            </div>
          </div>

          {!isEditingProfile && (
            <AdminButton variant="secondary" onClick={handleStartEditing} className="self-start sm:self-auto">
              <Pencil className="h-3.5 w-3.5 text-[#F15A24]" aria-hidden="true" />
              Edit profile
            </AdminButton>
          )}
        </div>

        {error && (
          <div
            role="alert"
            className="mt-5 flex items-center gap-2.5 rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-xs font-medium text-red-200"
          >
            <AlertCircle className="h-4 w-4 shrink-0 text-red-400" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        <AdminToast message={successMessage} onClose={() => setSuccessMessage('')} />

        {/* Profile Details — Read-Only Mode or Editing Form */}
        {!isEditingProfile ? (
          <div className="mt-6 rounded-xl border border-white/[0.06] bg-[#141414] p-5">
            <p className="text-xs font-medium text-zinc-400">Full name</p>
            <p className="mt-1 text-sm font-semibold text-white">
              {displayName || (
                <button
                  type="button"
                  onClick={handleStartEditing}
                  className="font-medium text-[#fb784b] hover:underline"
                >
                  Add your name
                </button>
              )}
            </p>
          </div>
        ) : (
          <form onSubmit={handleSaveProfile} className="mt-6 space-y-4">
            <div>
              <label
                htmlFor="admin-full-name"
                className="mb-1.5 block text-xs font-semibold tracking-wider text-zinc-300 uppercase"
              >
                Full Name
              </label>
              <input
                id="admin-full-name"
                type="text"
                autoFocus
                value={fullNameDraft}
                onChange={(e) => setFullNameDraft(e.target.value)}
                placeholder="Enter admin full name"
                className="min-h-[44px] w-full rounded-xl border border-white/10 bg-[#171717] px-4 py-2.5 text-sm text-white placeholder-zinc-400 focus:border-[#F15A24] focus:outline-none"
              />
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <AdminButton variant="secondary" disabled={saving} onClick={handleCancelEditing}>
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                Cancel
              </AdminButton>
              <AdminButton type="submit" disabled={saving}>
                {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                Save Changes
              </AdminButton>
            </div>
          </form>
        )}
      </section>

      {/* Account Information */}
      <section className="rounded-2xl border border-white/10 bg-[#1a1a1a] p-6">
        <div className="flex items-center gap-2 border-b border-white/[0.08] pb-4">
          <ShieldCheck className="h-5 w-5 text-[#F15A24]" />
          <h3 className="text-sm font-semibold text-white">
            Account information
          </h3>
        </div>

        <dl className="mt-4 grid grid-cols-1 gap-4 text-xs sm:grid-cols-3">
          <div className="rounded-xl border border-white/[0.06] bg-[#141414] p-4">
            <dt className="font-medium text-zinc-400">Role</dt>
            <dd className="mt-1 text-sm font-semibold text-white">{formattedRole}</dd>
          </div>

          <div className="rounded-xl border border-white/[0.06] bg-[#141414] p-4">
            <dt className="font-medium text-zinc-400">Email address</dt>
            <dd className="mt-1 text-sm font-semibold text-white">{displayEmail || '—'}</dd>
          </div>

          <div className="rounded-xl border border-white/[0.06] bg-[#141414] p-4">
            <dt className="font-medium text-zinc-400">Account created</dt>
            <dd className="mt-1 text-sm text-white">{formatDateTime(adminProfile?.createdAt)}</dd>
          </div>
        </dl>
      </section>

      {/* Authenticated password change */}
      <section className="rounded-2xl border border-white/10 bg-[#1a1a1a] p-6">
        <div className="flex items-center gap-2 border-b border-white/[0.08] pb-4">
          <KeyRound className="h-5 w-5 text-[#F15A24]" />
          <h3 className="font-display text-xl font-bold tracking-wide text-white uppercase">
            Change Password
          </h3>
        </div>

        <p className="mt-4 text-xs leading-relaxed text-[#A1A1AA]">
          Enter your current password to change it. Changing your password will sign you out of this session.
        </p>

        {passwordError && (
          <div
            role="alert"
            className="mt-4 flex items-center gap-2.5 rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-xs font-medium text-red-200"
          >
            <AlertCircle className="h-4 w-4 shrink-0 text-red-400" />
            <span>{passwordError}</span>
          </div>
        )}

        <form onSubmit={handleChangePassword} className="mt-5 space-y-3">
          <input type="password" autoComplete="current-password" required value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} placeholder="Current password" aria-label="Current password" className="min-h-[44px] w-full rounded-xl border border-white/10 bg-[#171717] px-4 py-2.5 text-sm text-white" />
          <input type="password" autoComplete="new-password" required minLength={12} value={newPassword} onChange={(event) => setNewPassword(event.target.value)} placeholder="New password (12 or more characters)" aria-label="New password" className="min-h-[44px] w-full rounded-xl border border-white/10 bg-[#171717] px-4 py-2.5 text-sm text-white" />
          <input type="password" autoComplete="new-password" required value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} placeholder="Confirm new password" aria-label="Confirm new password" className="min-h-[44px] w-full rounded-xl border border-white/10 bg-[#171717] px-4 py-2.5 text-sm text-white" />
          <button
            type="submit"
            disabled={changingPassword}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-gradient-to-r from-[#F15A24] to-[#E94B16] px-5 py-2.5 text-xs font-bold tracking-wider text-white uppercase shadow-lg shadow-[#F15A24]/25 transition-all hover:brightness-110 disabled:opacity-60"
          >
            {changingPassword ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <KeyRound className="h-3.5 w-3.5" />
            )}
            {changingPassword ? 'Changing Password...' : 'Change Password'}
          </button>
        </form>
      </section>
    </div>
  );
}
