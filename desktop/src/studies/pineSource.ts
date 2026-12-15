export const maxSourceLength=8192;

export function validateSourceText(value:unknown){
  if(typeof value!=='string'||!value.trim()||value.length>maxSourceLength)
    throw Error('Use 1 to 8,192 characters of Pine source.');
  if(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(value))
    throw Error('Remove binary data or text direction controls before import or export.');
  return value.replace(/\r\n?/g,'\n');
}
