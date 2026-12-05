declare module "@luma.gl/webgl/debug" {
  // eslint-disable-next-line no-unused-vars
  export function initializeSpectorJS(props: {
    debugSpectorJS?: boolean;
    debugSpectorJSUrl?: string;
    gl?: WebGL2RenderingContext;
  }): unknown;
}
