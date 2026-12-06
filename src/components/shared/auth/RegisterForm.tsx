'use client';

import { useState, type FormEvent } from 'react';
import { Link } from '@/i18n/navigation';
import { isValidEmail, passwordValidationKey } from '@/lib/validators';
import { useAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/button';
import FormInput from '@/components/ui/FormInput';
import { useAsyncAction } from '@/components/shared/hooks/useAsyncAction';
import { localMessage } from '@/utils/localMessages';

export default function RegisterForm() {
  const [registered, setRegistered] = useState(false);
  const { register } = useAuth();

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [passwordConfirm, setPasswordConfirm] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const { execute: submitRegister, isLoading: isSubmitting } = useAsyncAction(
    async () => {
      await register(email, password, name);
      setPassword('');
      setPasswordConfirm('');
      setRegistered(true);
    },
    { errorMessage: localMessage('auth.registerError') },
  );

  const validate = (): boolean => {
    const next: Record<string, string> = {};
    if (name.length < 1 || name.length > 100) next.name = localMessage('auth.validation.nameTooShort');
    if (!isValidEmail(email)) next.email = localMessage('auth.validation.emailInvalid');
    const passwordError = passwordValidationKey(password);
    if (passwordError) next.password = localMessage(`auth.validation.${passwordError}`);
    if (password !== passwordConfirm) next.passwordConfirm = localMessage('auth.validation.passwordMismatch');
    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!validate()) return;
    void submitRegister();
  };

  return (
    <div className="mx-auto max-w-sm w-full">
      <h1 className="editorial-page-header typo-h1 font-normal">{localMessage('auth.registerTitle')}</h1>

      {registered ? (
        <p role="status" className="typo-body-sm">{localMessage('auth.recovery.registerSuccess')}</p>
      ) : <form onSubmit={handleSubmit} className="space-y-4">
        <FormInput id="name" type="text" autoComplete="name" required value={name} onChange={(e) => setName(e.target.value)} label={localMessage('auth.name')} error={errors.name} placeholder={localMessage('auth.namePlaceholder')} />

        <FormInput id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} label={localMessage('auth.email')} error={errors.email} placeholder={localMessage('auth.emailPlaceholder')} />

        <FormInput id="password" type="password" autoComplete="new-password" required value={password} onChange={(e) => setPassword(e.target.value)} label={localMessage('auth.password')} error={errors.password} placeholder={localMessage('auth.passwordHint')} />

        <FormInput id="passwordConfirm" type="password" autoComplete="new-password" required value={passwordConfirm} onChange={(e) => setPasswordConfirm(e.target.value)} label={localMessage('auth.passwordConfirm')} error={errors.passwordConfirm} placeholder={localMessage('auth.passwordConfirmPlaceholder')} />

        <Button type="submit" variant="black" className="w-full" disabled={isSubmitting}>
          {isSubmitting ? localMessage('auth.registerSubmitting') : localMessage('auth.registerSubmit')}
        </Button>
      </form>}

      <p className="mt-6 typo-body-sm text-muted-foreground">
        {localMessage('auth.hasAccount')}{' '}
        <Link href="/login" className="editorial-link">{localMessage('auth.loginSubmit')}</Link>
      </p>
    </div>
  );
}
