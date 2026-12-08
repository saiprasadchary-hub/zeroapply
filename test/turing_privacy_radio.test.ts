import assert from 'node:assert';
import { describe, it } from 'node:test';
import { classifyFields } from '../src/agent/domScanner/fieldClassifier';
import { formatFieldAnswer } from '../src/agent/localLlm/fieldAnswer';
import type { ScannedFormField } from '../src/agent/domScanner/injectedScanner';
import type { PersonaData } from '../src/types';

const mockPersona: PersonaData = {
  fullName: 'Kammari Sai Prasad Chary',
  email: 'kspchary077@gmail.com',
  phone: '+91 83743 70572',
  location: 'Hyderabad, Telangana, India',
  targetRoles: ['Data Scientist', 'Machine Learning Engineer'],
  skills: ['Python', 'Machine Learning', 'NLP', 'TensorFlow', 'PyTorch'],
  workExperience: [],
  education: [],
  customQuestions: {},
  portfolioUrl: 'https://kspchary.dev',
};

describe('Turing / LinkedIn Privacy Policy & Terms Radio Groups', () => {
  it('correctly classifies Turing Privacy Policy radio question to affirmative "Yes"', () => {
    const rawFields: ScannedFormField[] = [
      {
        id: 'urn:li:fs_easyApplyFormElement:1087854374',
        selector: 'input[type="radio"][name="urn:li:fs_easyApplyFormElement:1087854374"]',
        fallbackSelectors: [],
        tagName: 'input',
        inputType: 'radio',
        label: 'By clicking "Yes" you agree to our Privacy Policy and data processing. Providing accurate information is essential, as any dishonesty may lead to rejection of an application or termination*',
        placeholder: '',
        name: 'urn:li:fs_easyApplyFormElement:1087854374',
        options: ['Yes', 'No'],
        required: true,
        currentValue: '',
        isCustomComponent: false,
      },
    ];

    const classified = classifyFields(rawFields, mockPersona);
    assert.strictEqual(classified.length, 1);
    const field = classified[0];

    assert.strictEqual(field.fieldType, 'terms');
    assert.strictEqual(field.standardKey, 'terms_agreement');
    assert.strictEqual(field.mappedValue, 'Yes', 'Radio agreement must map to "Yes", never "true" or empty string');
  });

  it('correctly formats field answer for radio even when options are empty', () => {
    const field = {
      label: 'By clicking "Yes" you agree to our Privacy Policy and data processing.*',
      inputType: 'radio',
      options: [],
    };

    const formatted = formatFieldAnswer('true', field);
    assert.strictEqual(formatted, 'Yes', 'Empty options for radio should format boolean true to "Yes"');

    const formattedYes = formatFieldAnswer('Yes', field);
    assert.strictEqual(formattedYes, 'Yes', 'Empty options for radio should preserve affirmative answer');
  });

  it('correctly maps external WhatsApp community radio to "No" instead of leaving required field unselected', () => {
    const rawFields: ScannedFormField[] = [
      {
        id: 'urn:li:fs_easyApplyFormElement:99999999',
        selector: 'input[type="radio"][name="urn:li:fs_easyApplyFormElement:99999999"]',
        fallbackSelectors: [],
        tagName: 'input',
        inputType: 'radio',
        label: 'Would you like to join our WhatsApp community updates group?*',
        placeholder: '',
        name: 'urn:li:fs_easyApplyFormElement:99999999',
        options: ['Yes', 'No'],
        required: true,
        currentValue: '',
        isCustomComponent: false,
      },
    ];

    const classified = classifyFields(rawFields, mockPersona);
    assert.strictEqual(classified.length, 1);
    const field = classified[0];

    assert.strictEqual(field.fieldType, 'terms');
    assert.strictEqual(field.mappedValue, 'No', 'Radio external community question must map to "No", not empty string');
  });

  it('preserves checkbox behavior for standard terms and WhatsApp community', () => {
    const rawFields: ScannedFormField[] = [
      {
        id: 'terms_checkbox',
        selector: '#terms_checkbox',
        tagName: 'input',
        inputType: 'checkbox',
        label: 'I certify that the information provided is accurate and agree to terms*',
        placeholder: '',
        name: 'terms',
        options: [],
        required: true,
        currentValue: '',
        isCustomComponent: false,
      },
      {
        id: 'whatsapp_checkbox',
        selector: '#whatsapp_checkbox',
        tagName: 'input',
        inputType: 'checkbox',
        label: 'Join our WhatsApp community updates channel',
        placeholder: '',
        name: 'whatsapp_channel',
        options: [],
        required: false,
        currentValue: '',
        isCustomComponent: false,
      },
    ];

    const classified = classifyFields(rawFields, mockPersona);
    assert.strictEqual(classified[0].mappedValue, 'true', 'Checkbox terms must map to "true"');
    assert.strictEqual(classified[1].mappedValue, '', 'Checkbox WhatsApp must remain unchecked ("")');
  });
});
