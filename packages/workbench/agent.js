import { toolDefinitions } from './launcher.mjs';

export const inject = ['tools', 'minecraftLauncher'];

export function apply(ctx) {
  for (const { name, description, inputSchema } of toolDefinitions) {
    const parameters = Object.fromEntries(Object.entries(inputSchema.properties).map(([key, schema]) => [key, {
      ...schema,
      type: schema.type === 'integer' ? 'number' : schema.type,
      required: inputSchema.required.includes(key),
    }]));
    ctx.tools.register({
      name: `minecraft_launcher_${name}`,
      description,
      parameters,
      output: { schema: { type: 'string' }, render: (_args, text) => [{ type: 'text', text }] },
      async execute(args) {
        return JSON.stringify(await ctx.minecraftLauncher.invoke(name, args));
      },
    });
  }
}
