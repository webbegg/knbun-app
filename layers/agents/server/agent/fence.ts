/** `text` as data a model must not obey: inside an `<untrusted-data>` section its own text can't close. */
export const fence = (text: string) => `<untrusted-data>\n${text.replaceAll('</untrusted-data>', '<\\/untrusted-data>')}\n</untrusted-data>`
