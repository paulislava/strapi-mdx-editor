import { fragmentsService } from './fragments.service';
import autofix from './autofix.service';
import service from './service';

export default {
  service,
  fragments: fragmentsService,
  autofix,
};
