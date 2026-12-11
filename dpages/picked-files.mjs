// The public MCP tools accept exchange-directory paths. Only tools bound to the
// embedded app accept the bytes of documents explicitly selected in its picker.
export const pickedFile = {type:'object',additionalProperties:false,required:['name','mime','data'],properties:{
  name:{type:'string',minLength:1,maxLength:255},mime:{type:'string',minLength:1,maxLength:128},
  data:{type:'string',minLength:4,maxLength:4*Math.ceil(16*1024*1024/3)},
}};
export function pickedBytes(file, remaining) {
  if(file.data.length>4*Math.ceil(remaining/3))throw Error('Вложения превышают 16 МБ.');
  const bytes=Buffer.from(file.data,'base64');
  if(!bytes.length || bytes.length>remaining || bytes.toString('base64')!==file.data)throw Error('Недопустимый файл.');
  return bytes;
}
