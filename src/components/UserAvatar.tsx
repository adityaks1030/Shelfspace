import { useState } from 'react';
import { getInitials } from '../types/readspace';

interface UserAvatarProps {
  name: string;
  avatarUrl?: string | null;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<UserAvatarProps['size']>, string> = {
  xs: 'h-6 w-6 text-[10px]',
  sm: 'h-9 w-9 text-xs',
  md: 'h-11 w-11 text-sm',
  lg: 'h-20 w-20 text-2xl',
};

export function UserAvatar({ name, avatarUrl, size = 'sm', className = '' }: UserAvatarProps) {
  const [failed, setFailed] = useState(false);
  const showImg = Boolean(avatarUrl) && !failed;

  return (
    <div
      className={`rounded-full overflow-hidden shrink-0 bg-gradient-to-br from-[#7C3AED] to-[#312E81] flex items-center justify-center font-semibold text-white border border-[#8B5CF6]/35 ${SIZE_CLASSES[size]} ${className}`}
    >
      {showImg ? (
        <img
          src={avatarUrl!}
          alt={name}
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="h-full w-full object-cover"
        />
      ) : (
        <span>{getInitials(name)}</span>
      )}
    </div>
  );
}
