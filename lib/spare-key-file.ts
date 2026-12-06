// The owner's spare keys as a plain text file to download or print: plain text so it opens and prints
// anywhere. Used when the circle is set up and when the owner makes a new set (from Crewtavo's keyFile).

export const KEY_FILE_NAME = "ascrivia-spare-keys.txt"

export function keyFileText({ circleName, email, address, made, keys }: { circleName: string; email: string; address: string; made: Date; keys: string[] }): string {
  return [
    "Ascrivia spare keys",
    "",
    `Circle: ${circleName}`,
    `Account: ${email}`,
    `Address: ${address}`,
    `Made: ${made.toLocaleDateString()}`,
    "",
    'Forgot your password? On the sign-in page, choose "Forgot your password?", then',
    '"Use a spare key", and type your email and one of these keys. Each key works once.',
    "",
    "Keep this somewhere safe. Anyone who has a key and knows your email can get into your account.",
    "",
    "Spare keys:",
    ...keys.map((key, index) => `${index + 1}. ${key}`),
    "",
  ].join("\n")
}
