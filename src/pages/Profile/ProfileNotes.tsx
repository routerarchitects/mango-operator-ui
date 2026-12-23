import { useState, type FormEvent } from 'react';
import { Button, Dialog, Field, HStack, IconButton, Portal, Stack, Table, Text, Textarea } from '@chakra-ui/react';
import { getApiErrorMessage } from '@/api/errors';
import { addOwnProfileNote } from '@/api/profile';
import { Icon } from '@/components/icons/Icon';
import { toaster } from '@/components/ui/toaster';
import { themeColors } from '@/theme';
import type { User } from '@/types/auth';
import { formatProfileDate } from './formatProfileDate';
import { ProfileSection } from './ProfileSection';
import { profileStyles } from './profileStyles';

const pageSize = 10;

export function ProfileNotes({ user }: { user: User }) {
  const [isAdding, setIsAdding] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState('');
  const [page, setPage] = useState(0);
  const canAdd = user.userRole === 'root' || user.userRole === 'admin';
  const notes = [...(user.notes ?? [])].sort((a, b) => b.created - a.created);
  const pageCount = Math.ceil(notes.length / pageSize);
  const visiblePage = Math.min(page, Math.max(0, pageCount - 1));

  const saveNote = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSaving || !canAdd) return;
    const note = String(new FormData(event.currentTarget).get('note') ?? '').trim();
    if (!note) {
      setError('Enter a note.');
      return;
    }
    setIsSaving(true);
    setError('');
    try {
      const updated = await addOwnProfileNote(note);
      toaster.success({ title: 'Note added.' });
      if (!updated) toaster.warning({ title: 'Refresh the profile to see the new note.' });
      setPage(0);
      setIsAdding(false);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Could not add the note.'));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <ProfileSection
      title="Notes"
      action={canAdd && (
        <IconButton {...profileStyles.action} size="sm" aria-label="Add note" title="Add note" onClick={() => {
          setError('');
          setIsAdding(true);
        }}>
          <Icon name="plus" size={16} />
        </IconButton>
      )}
    >
      {notes.length === 0 ? (
        <Text fontSize="sm" color={themeColors.text.muted}>No notes found.</Text>
      ) : (
        <Stack gap={3}>
          <Table.ScrollArea>
            <Table.Root size="sm" aria-label="Profile notes">
              <Table.Header bg={themeColors.canvas.bg}>
                <Table.Row>
                  <Table.ColumnHeader>Date</Table.ColumnHeader>
                  <Table.ColumnHeader>Note</Table.ColumnHeader>
                  <Table.ColumnHeader>By</Table.ColumnHeader>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {notes.slice(visiblePage * pageSize, (visiblePage + 1) * pageSize).map((note, index) => (
                  <Table.Row key={`${note.created}-${visiblePage * pageSize + index}`}>
                    <Table.Cell>{formatProfileDate(note.created) ?? 'Unavailable'}</Table.Cell>
                    <Table.Cell whiteSpace="pre-wrap" overflowWrap="anywhere">{note.note}</Table.Cell>
                    <Table.Cell overflowWrap="anywhere">{note.createdBy || 'Unavailable'}</Table.Cell>
                  </Table.Row>
                ))}
              </Table.Body>
            </Table.Root>
          </Table.ScrollArea>
          {pageCount > 1 && (
            <HStack justify="flex-end">
              <IconButton {...profileStyles.action} size="xs" aria-label="Previous notes page" disabled={visiblePage === 0}
                onClick={() => setPage(visiblePage - 1)}>
                <Icon name="chevronLeft" size={14} />
              </IconButton>
              <Text fontSize="sm">Page {visiblePage + 1} of {pageCount}</Text>
              <IconButton {...profileStyles.action} size="xs" aria-label="Next notes page" disabled={visiblePage + 1 >= pageCount}
                onClick={() => setPage(visiblePage + 1)}>
                <Icon name="chevronRight" size={14} />
              </IconButton>
            </HStack>
          )}
        </Stack>
      )}
      {isAdding && canAdd && (
        <Dialog.Root open closeOnEscape={!isSaving} closeOnInteractOutside={!isSaving}
          onOpenChange={({ open }) => { if (!open && !isSaving) setIsAdding(false); }}>
          <Portal>
            <Dialog.Backdrop />
            <Dialog.Positioner>
              <Dialog.Content>
                <form onSubmit={saveNote}>
                  <Dialog.Header><Dialog.Title>Add note</Dialog.Title></Dialog.Header>
                  <Dialog.Body>
                    <Field.Root required>
                      <Field.Label {...profileStyles.label}>Note</Field.Label>
                      <Textarea {...profileStyles.field} name="note" minH="100px" autoFocus disabled={isSaving} />
                    </Field.Root>
                    {error && <Text role="alert" mt={3} color={themeColors.status.error.text}>{error}</Text>}
                  </Dialog.Body>
                  <Dialog.Footer>
                    <Button {...profileStyles.action} type="button" disabled={isSaving} onClick={() => setIsAdding(false)}>
                      Cancel
                    </Button>
                    <Button {...profileStyles.primary} type="submit" loading={isSaving}>Add note</Button>
                  </Dialog.Footer>
                </form>
              </Dialog.Content>
            </Dialog.Positioner>
          </Portal>
        </Dialog.Root>
      )}
    </ProfileSection>
  );
}
