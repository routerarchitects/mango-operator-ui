import { Avatar } from '@chakra-ui/react';
import { useGetUserAvatar } from '@/api/users';
import type { User } from '@/types/auth';
import { themeColors } from '@/theme';

function ProfileAvatarImage({ id, avatar }: { id: string; avatar: string }) {
  const { data: avatarUrl } = useGetUserAvatar(id, avatar);
  return avatarUrl ? <Avatar.Image src={avatarUrl} alt="" /> : null;
}

export function ProfileAvatar({ user, size = 'xs' }: {
  user: Pick<User, 'id' | 'avatar' | 'name' | 'email'> | null;
  size?: 'xs' | 'xl';
}) {
  const name = user?.name || user?.email;
  const avatar = user?.avatar;

  return (
    <Avatar.Root size={size} flexShrink={0} bg={themeColors.avatar.blue} color={themeColors.text.inverse}>
      <Avatar.Fallback name={name} />
      {user?.id && avatar && avatar !== '0' && <ProfileAvatarImage id={user.id} avatar={avatar} />}
    </Avatar.Root>
  );
}
