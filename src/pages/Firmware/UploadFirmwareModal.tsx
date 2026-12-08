import { useMemo, useState, type FormEvent } from 'react';
import {
  Box, Button, Combobox, Dialog, Field, Input, NativeSelect, Portal, Stack, Switch, Text, Textarea,
  createListCollection,
} from '@chakra-ui/react';
import { getApiErrorMessage } from '@/api/errors';
import { getFmsCapabilities } from '@/api/fms/capabilities';
import { useMergedDeviceTypeCatalog, useUploadFirmwareMultipart } from '@/api/fms/catalog';
import { hasFmsResponseStatus } from '@/api/fms/errors';
import type { FirmwareNote, FmsPlatform } from '@/api/fms/types';
import { MissingFirmwareBadge } from '@/components/ui/MissingFirmwareBadge';
import { themeColors } from '@/theme';
import { FirmwareNotesFields } from './FirmwareNotesFields';

interface UploadFirmwareModalProps {
  deviceType?: string;
  platform?: FmsPlatform;
  onClose: () => void;
}

const uploadErrorMessage = (error: unknown) => {
  if (hasFmsResponseStatus(error, 409)) {
    const detail = getApiErrorMessage(error);
    return detail === 'Conflict: Resource in use'
      ? 'A firmware build with this Device Type and Revision or filename already exists.'
      : detail;
  }
  if (hasFmsResponseStatus(error, 413)) {
    return getApiErrorMessage(error, 'The firmware file exceeds the upload limit.');
  }
  return getApiErrorMessage(error, 'Could not upload firmware.');
};

const UploadFirmwareForm = ({
  deviceType: initialDeviceType = '',
  platform: initialPlatform,
  onClose,
}: UploadFirmwareModalProps) => {
  const { mergedCatalog } = useMergedDeviceTypeCatalog();
  const upload = useUploadFirmwareMultipart();
  const [deviceType, setDeviceType] = useState(initialDeviceType);
  const [platform, setPlatform] = useState<FmsPlatform | ''>(initialPlatform ?? '');
  const [revision, setRevision] = useState('');
  const [isRC, setIsRC] = useState(false);
  const [firmware, setFirmware] = useState<File>();
  const [release, setRelease] = useState('');
  const [description, setDescription] = useState('');
  const [imageDate, setImageDate] = useState('');
  const [firmwareHash, setFirmwareHash] = useState('');
  const [notes, setNotes] = useState<FirmwareNote[]>([]);
  const collection = useMemo(() => {
    const query = deviceType.trim().toLowerCase();
    return createListCollection({
      items: (mergedCatalog?.deviceTypes ?? []).filter((type) => type.toLowerCase().includes(query)),
    });
  }, [deviceType, mergedCatalog]);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (upload.isPending || !deviceType.trim() || !platform || !revision.trim() || !firmware) return;

    const enteredNotes = notes.filter(({ note }) => note.trim());
    upload.mutate({
      deviceType: deviceType.trim(),
      platform,
      revision: revision.trim(),
      isRC,
      release: release.trim() || undefined,
      description: description.trim() || undefined,
      imageDate: imageDate ? Date.parse(imageDate) / 1000 : undefined,
      firmwareHash: firmwareHash.trim() || undefined,
      notes: enteredNotes.length ? enteredNotes : undefined,
      firmware,
    }, { onSuccess: onClose });
  };

  return (
    <Dialog.Root
      open
      onOpenChange={({ open }) => { if (!open && !upload.isPending) onClose(); }}
      closeOnEscape={!upload.isPending}
      closeOnInteractOutside={!upload.isPending}
      scrollBehavior="inside"
      size="lg"
    >
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content>
            <Dialog.Header><Dialog.Title>Upload Firmware</Dialog.Title></Dialog.Header>
            <Dialog.Body asChild>
              <form id="upload-firmware-form" onSubmit={submit}>
                <Stack gap={4}>
                  <Combobox.Root
                    collection={collection}
                    inputValue={deviceType}
                    allowCustomValue
                    openOnClick
                    required
                    disabled={upload.isPending}
                    positioning={{ strategy: 'fixed', hideWhenDetached: true }}
                    onInputValueChange={({ inputValue }) => setDeviceType(inputValue)}
                    onValueChange={({ value }) => { if (value[0]) setDeviceType(value[0]); }}
                  >
                    <Combobox.Label display="flex" alignItems="center" gap={2}>
                      Device Type
                      {mergedCatalog?.missingDeviceTypes.has(deviceType) && <MissingFirmwareBadge />}
                    </Combobox.Label>
                    <Combobox.Control>
                      <Combobox.Input placeholder="Search or enter a Device Type" required />
                      <Combobox.IndicatorGroup>
                        <Combobox.Trigger aria-label="Show device types" />
                      </Combobox.IndicatorGroup>
                    </Combobox.Control>
                    <Combobox.Positioner>
                      <Combobox.Content maxH="200px">
                        <Combobox.Empty>Enter a new Device Type.</Combobox.Empty>
                        {collection.items.map((type) => (
                          <Combobox.Item key={type} item={type} gap={2}>
                            <Combobox.ItemText flex="1">{type}</Combobox.ItemText>
                            {mergedCatalog?.missingDeviceTypes.has(type) && <MissingFirmwareBadge />}
                            <Combobox.ItemIndicator />
                          </Combobox.Item>
                        ))}
                      </Combobox.Content>
                    </Combobox.Positioner>
                  </Combobox.Root>
                  <Field.Root required disabled={upload.isPending}>
                    <Field.Label>Platform</Field.Label>
                    <NativeSelect.Root>
                      <NativeSelect.Field value={platform} onChange={(event) => setPlatform(event.target.value as FmsPlatform | '')}>
                        <option value="">Select a Platform</option>
                        <option value="ap">AP</option>
                        <option value="switch">Switch</option>
                        <option value="olg">OLG</option>
                      </NativeSelect.Field>
                      <NativeSelect.Indicator />
                    </NativeSelect.Root>
                  </Field.Root>
                  <Field.Root required disabled={upload.isPending}>
                    <Field.Label>Revision</Field.Label>
                    <Input maxLength={255} value={revision} onChange={(event) => setRevision(event.target.value)} />
                  </Field.Root>
                  <Switch.Root checked={isRC} disabled={upload.isPending} onCheckedChange={({ checked }) => setIsRC(checked)}>
                    <Switch.HiddenInput />
                    <Switch.Control />
                    <Switch.Label>Release Candidate</Switch.Label>
                  </Switch.Root>
                  <Field.Root required disabled={upload.isPending}>
                    <Field.Label>Binary File</Field.Label>
                    <Input
                      type="file"
                      accept=".bin,.img,.tar"
                      pt={1.5}
                      onChange={(event) => setFirmware(event.target.files?.[0])}
                    />
                  </Field.Root>
                  <Box as="details">
                    <Box as="summary" cursor="pointer" fontWeight="medium">Optional metadata</Box>
                    <Stack gap={4} pt={3}>
                      <Field.Root disabled={upload.isPending}>
                        <Field.Label>Release</Field.Label>
                        <Input maxLength={255} value={release} onChange={(event) => setRelease(event.target.value)} />
                      </Field.Root>
                      <Field.Root disabled={upload.isPending}>
                        <Field.Label>Description</Field.Label>
                        <Textarea maxLength={4096} value={description} onChange={(event) => setDescription(event.target.value)} />
                      </Field.Root>
                      <Field.Root disabled={upload.isPending}>
                        <Field.Label>Image Date (UTC)</Field.Label>
                        <Input
                          type="date"
                          min="1970-01-02"
                          max="2100-01-01"
                          value={imageDate}
                          onChange={(event) => setImageDate(event.target.value)}
                        />
                      </Field.Root>
                      <Field.Root disabled={upload.isPending}>
                        <Field.Label>SHA-256 Hash</Field.Label>
                        <Input value={firmwareHash} onChange={(event) => setFirmwareHash(event.target.value)} />
                      </Field.Root>
                      <FirmwareNotesFields notes={notes} onChange={setNotes} disabled={upload.isPending} />
                    </Stack>
                  </Box>
                  {upload.isError && (
                    <Text role="alert" fontSize="sm" color={themeColors.status.error.text}>
                      {uploadErrorMessage(upload.error)}
                    </Text>
                  )}
                </Stack>
              </form>
            </Dialog.Body>
            <Dialog.Footer>
              <Dialog.ActionTrigger asChild>
                <Button variant="outline" disabled={upload.isPending}>Cancel</Button>
              </Dialog.ActionTrigger>
              <Button
                type="submit"
                form="upload-firmware-form"
                loading={upload.isPending}
                loadingText="Uploading Firmware"
                disabled={!deviceType.trim() || !platform || !revision.trim() || !firmware}
              >
                Upload Firmware
              </Button>
            </Dialog.Footer>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
};

export const UploadFirmwareModal = (props: UploadFirmwareModalProps) =>
  getFmsCapabilities().canUploadFirmware ? <UploadFirmwareForm {...props} /> : null;
