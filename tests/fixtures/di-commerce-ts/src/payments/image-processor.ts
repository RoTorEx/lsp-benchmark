// Similar name and method, unrelated type.
export class ImageProcessor {
  process(path: string): string {
    return path.replace(/\.png$/, '.webp');
  }
}

export const HELP = 'To add a gateway write: class MyGateway implements PaymentProcessor { process() {} }';
