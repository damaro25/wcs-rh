import { Select, SimpleGrid, TextInput } from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { GENDERS, POPULATIONS } from '@wcs-rh/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fullName, useDepartments, useEmployeeSearch, usePositions, useSites } from '../api/hooks';

export interface IdentityValues {
  lastName: string;
  firstNames: string;
  gender: string;
  birthDate: string;
  nationality: string;
  phone: string;
  email: string;
  idNumber: string;
}

export interface AssignmentValues {
  siteId: string | null;
  departmentId: string | null;
  positionId: string | null;
  population: string | null;
  managerId: string | null;
}

type Errors = Record<string, string | undefined>;

/** Identity and contact block, shared by the creation form and the correction dialog. */
export function IdentityFields(props: {
  values: IdentityValues;
  onChange(patch: Partial<IdentityValues>): void;
  errors: Errors;
  showIdNumber: boolean;
}) {
  const { t } = useTranslation();
  const { values, onChange, errors } = props;
  return (
    <SimpleGrid cols={{ base: 1, sm: 2 }}>
      <TextInput
        label={t('employees.lastName')}
        value={values.lastName}
        onChange={(e) => onChange({ lastName: e.currentTarget.value })}
        error={errors.lastName}
        required
      />
      <TextInput
        label={t('employees.firstNames')}
        value={values.firstNames}
        onChange={(e) => onChange({ firstNames: e.currentTarget.value })}
        error={errors.firstNames}
        required
      />
      <Select
        label={t('employees.gender')}
        data={GENDERS.map((g) => ({ value: g, label: t(`employees.genders.${g}`) }))}
        value={values.gender || null}
        onChange={(v) => onChange({ gender: v ?? '' })}
        error={errors.gender}
        required
      />
      <TextInput
        type="date"
        label={t('employees.birthDate')}
        value={values.birthDate}
        onChange={(e) => onChange({ birthDate: e.currentTarget.value })}
        error={errors.birthDate}
        required
      />
      <TextInput
        label={t('employees.nationality')}
        description="GN, CN, FR…"
        maxLength={2}
        value={values.nationality}
        onChange={(e) => onChange({ nationality: e.currentTarget.value.toUpperCase() })}
        error={errors.nationality}
        required
      />
      {props.showIdNumber && (
        <TextInput
          label={t('employees.idNumber')}
          value={values.idNumber}
          onChange={(e) => onChange({ idNumber: e.currentTarget.value })}
          error={errors.idNumber}
        />
      )}
      <TextInput
        label={t('employees.phone')}
        value={values.phone}
        onChange={(e) => onChange({ phone: e.currentTarget.value })}
        error={errors.phone}
      />
      <TextInput
        type="email"
        label={t('employees.email')}
        value={values.email}
        onChange={(e) => onChange({ email: e.currentTarget.value })}
        error={errors.email}
      />
    </SimpleGrid>
  );
}

/**
 * Site → department → position cascade, plus population and manager. Changing a level clears the
 * levels below it, so an inconsistent combination cannot be picked.
 */
export function AssignmentFields(props: {
  values: AssignmentValues;
  onChange(patch: Partial<AssignmentValues>): void;
  errors: Errors;
  /** Fields to show; all by default. */
  fields?: ReadonlyArray<keyof AssignmentValues>;
  required?: boolean;
  excludeEmployeeId?: string;
  managerLabel?: string | null;
}) {
  const { t } = useTranslation();
  const { values, onChange, errors } = props;
  const show = (f: keyof AssignmentValues) => !props.fields || props.fields.includes(f);
  const sites = useSites();
  const departments = useDepartments(values.siteId);
  const positions = usePositions(values.departmentId);
  const [managerSearch, setManagerSearch] = useState('');
  const [debounced] = useDebouncedValue(managerSearch, 300);
  const managers = useEmployeeSearch(debounced);

  const managerOptions = (managers.data?.items ?? [])
    .filter((e) => e.id !== props.excludeEmployeeId)
    .map((e) => ({ value: e.id, label: `${fullName(e)} · ${e.employeeNumber} · ${e.site.code}` }));
  if (
    values.managerId &&
    props.managerLabel &&
    !managerOptions.some((o) => o.value === values.managerId)
  ) {
    managerOptions.unshift({ value: values.managerId, label: props.managerLabel });
  }

  return (
    <SimpleGrid cols={{ base: 1, sm: 2 }}>
      {show('siteId') && (
        <Select
          label={t('employees.site')}
          data={(sites.data ?? []).map((s) => ({ value: s.id, label: `${s.code} · ${s.name}` }))}
          value={values.siteId}
          onChange={(v) => onChange({ siteId: v, departmentId: null, positionId: null })}
          error={errors.siteId}
          required={props.required}
          searchable
        />
      )}
      {show('departmentId') && (
        <Select
          label={t('employees.department')}
          data={(departments.data ?? []).map((d) => ({ value: d.id, label: d.name }))}
          value={values.departmentId}
          onChange={(v) => onChange({ departmentId: v, positionId: null })}
          error={errors.departmentId}
          disabled={!values.siteId}
          required={props.required}
          searchable
        />
      )}
      {show('positionId') && (
        <Select
          label={t('employees.position')}
          data={(positions.data ?? []).map((p) => ({ value: p.id, label: p.title }))}
          value={values.positionId}
          onChange={(v) => onChange({ positionId: v })}
          error={errors.positionId}
          disabled={!values.departmentId}
          required={props.required}
          searchable
        />
      )}
      {show('population') && (
        <Select
          label={t('employees.population')}
          data={POPULATIONS.map((p) => ({ value: p, label: t(`employees.populations.${p}`) }))}
          value={values.population}
          onChange={(v) => onChange({ population: v })}
          error={errors.population}
          required={props.required}
        />
      )}
      {show('managerId') && (
        <Select
          label={t('employees.manager')}
          placeholder={t('employees.searchPlaceholder')}
          data={managerOptions}
          value={values.managerId}
          onChange={(v) => onChange({ managerId: v })}
          searchValue={managerSearch}
          onSearchChange={setManagerSearch}
          error={errors.managerId}
          searchable
          clearable
          filter={({ options }) => options}
          nothingFoundMessage={debounced.length >= 2 ? t('common.noData') : undefined}
        />
      )}
    </SimpleGrid>
  );
}
