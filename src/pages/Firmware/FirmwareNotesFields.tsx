import { Button, Field, Stack, Text, Textarea } from '@chakra-ui/react';
import type { FirmwareNote } from '@/api/fms/types';

interface FirmwareNotesFieldsProps {
  notes: FirmwareNote[];
  onChange: (notes: FirmwareNote[]) => void;
  disabled: boolean;
  required?: boolean;
}

export const FirmwareNotesFields = ({ notes, onChange, disabled, required }: FirmwareNotesFieldsProps) => (
  <Stack as="fieldset" gap={3}>
    <Text as="legend" fontWeight="medium" fontSize="sm" mb={2}>Release Notes</Text>
    {notes.map((note, index) => (
      <Field.Root key={index} disabled={disabled} required={required}>
        <Field.Label>Note {index + 1}</Field.Label>
        <Textarea
          maxLength={4096}
          value={note.note}
          onChange={(event) => onChange(notes.map((entry, position) =>
            position === index ? { ...entry, note: event.target.value } : entry,
          ))}
        />
        <Button
          type="button"
          size="xs"
          variant="ghost"
          alignSelf="start"
          disabled={disabled}
          aria-label={`Remove note ${index + 1}`}
          onClick={() => onChange(notes.filter((_, position) => position !== index))}
        >
          Remove note
        </Button>
      </Field.Root>
    ))}
    <Button
      type="button"
      size="sm"
      variant="outline"
      alignSelf="start"
      disabled={disabled || notes.length >= 128}
      onClick={() => onChange([...notes, { note: '' }])}
    >
      Add note
    </Button>
  </Stack>
);
